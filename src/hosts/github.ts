import type { PrComment } from '../tasks/types.ts';
// GitHub REST adapter (github.com or GitHub Enterprise Server).
// Authenticates with a token from an env var named in the project config,
// e.g. an installation token for a team GitHub App or a CI secret.
// Needs read-only permissions: contents, pull_requests, checks, statuses, metadata.

import { GATE_CHECK, PROOF_BRANCH } from '../names.ts';
import { checkList } from './check-list.ts';
import { firstError, logTail } from './ci-error.ts';
import { githubFetch } from './request.ts';
import type { ChecksState, PullRequestFacts, Review } from '../types.ts';
import type { FailingCheck, GitHost, PullRequestSummary } from './host.ts';

export type FetchFn = typeof fetch;

/** A token, or a function that gets one (a GitHub App installation token, refreshed before it expires). */
export type TokenLike = string | undefined | (() => Promise<string | undefined>);
export const resolveToken = async (t: TokenLike): Promise<string | undefined> => (typeof t === 'function' ? t() : t);

export class GitHubHost implements GitHost {
  private apiUrl: string;
  private repo: string;
  private token: TokenLike;
  private fetchFn: FetchFn;

  constructor(opts: { apiUrl: string; repo: string; token?: TokenLike; fetchFn?: FetchFn }) {
    this.apiUrl = opts.apiUrl.replace(/\/+$/, '');
    this.repo = opts.repo;
    this.token = opts.token;
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  private async request(path: string, accept = 'application/vnd.github+json'): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'masna',
    };
    const token = await resolveToken(this.token);
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await githubFetch(this.fetchFn, `${this.apiUrl}${path}`, { headers });
    return res;
  }

  private async json<T = any>(path: string): Promise<T> {
    const res = await this.request(path);
    if (!res.ok) throw new Error(`GitHub ${res.status} for ${path}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  }

  /** Follows `per_page` pagination up to `max` items. */
  private async paged<T = any>(path: string, max = 3000, pick?: (body: any) => T[]): Promise<T[]> {
    const out: T[] = [];
    const sep = path.includes('?') ? '&' : '?';
    for (let page = 1; out.length < max; page++) {
      const body = await this.json(`${path}${sep}per_page=100&page=${page}`);
      const items: T[] = pick ? pick(body) : body;
      out.push(...items);
      if (items.length < 100) break;
    }
    return out.slice(0, max);
  }

  private r(): string {
    return `/repos/${this.repo}`;
  }

  async getDefaultBranch(): Promise<string> {
    return (await this.json(this.r())).default_branch;
  }

  async mergeable(number: number): Promise<boolean | null> {
    return (await this.json(`${this.r()}/pulls/${number}`)).mergeable ?? null;
  }

  async getPullRequest(number: number): Promise<PullRequestFacts> {
    const pr = await this.json(`${this.r()}/pulls/${number}`);
    const files = await this.paged(`${this.r()}/pulls/${number}/files`);
    const checks = await this.getChecksState(pr.head.sha);
    const state: PullRequestFacts['state'] = pr.merged_at ? 'merged' : pr.state === 'open' ? 'open' : 'closed';
    return {
      host: 'github',
      repo: this.repo,
      number,
      url: pr.html_url,
      title: pr.title,
      author: pr.user?.login ?? 'unknown',
      authorIsBot: pr.user?.type === 'Bot',
      isDraft: Boolean(pr.draft),
      state,
      baseRef: pr.base.ref,
      baseSha: pr.base.sha,
      headSha: pr.head.sha,
      headRef: pr.head.ref,
      headRepo: pr.head.repo?.full_name,
      mergeCommitSha: pr.merged_at ? pr.merge_commit_sha : undefined,
      createdAt: pr.created_at,
      mergedAt: pr.merged_at ?? undefined,
      labels: (pr.labels ?? []).map((l: any) => l.name),
      files: files.map((f: any) => ({
        path: f.filename,
        previousPath: f.previous_filename,
        status: f.status,
        additions: f.additions,
        deletions: f.deletions,
      })),
      additions: pr.additions,
      deletions: pr.deletions,
      checks,
    };
  }

  /** Combines check runs (Actions etc.) and legacy commit statuses into one state. */
  async listChecks(sha: string) {
    const [runs, status] = await Promise.all([
      this.paged(`${this.r()}/commits/${sha}/check-runs`, 500, (b) => b.check_runs),
      this.json(`${this.r()}/commits/${sha}/status`),
    ]);
    return checkList(runs, status.statuses ?? []);
  }

  /**
   * Why CI failed: the newest failing run of each check (at most three), with the failed step and the
   * first error lines of its log for GitHub Actions jobs. Reading a log needs the actions:read
   * permission; without it the check's own title or summary is used, or nothing. With `logLines`, the
   * end of the failed step's log comes too.
   */
  async failingChecks(sha: string, opts: { logLines?: number } = {}): Promise<FailingCheck[]> {
    const runs = await this.paged(`${this.r()}/commits/${sha}/check-runs`, 500, (b) => b.check_runs);
    const newest = new Map<string, any>();
    for (const r of runs) {
      if (r.name === GATE_CHECK) continue;
      const had = newest.get(r.name);
      if (!had || (r.id ?? 0) > (had.id ?? 0)) newest.set(r.name, r);
    }
    const failed = [...newest.values()].filter((r) => r.status === 'completed' && ['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure'].includes(r.conclusion)).slice(0, 3);
    const out: FailingCheck[] = [];
    for (const r of failed) {
      const c: FailingCheck = { name: r.name, url: typeof r.html_url === 'string' ? r.html_url : undefined };
      const own = [r.output?.title, r.output?.summary].find((x) => typeof x === 'string' && x.trim());
      if (own) c.error = String(own).split('\n')[0].slice(0, 220);
      if (r.app?.slug === 'github-actions') {
        try {
          const job = await this.json(`${this.r()}/actions/jobs/${r.id}`);
          c.step = (job.steps ?? []).find((s: any) => s.conclusion === 'failure')?.name;
          const res = await this.request(`${this.r()}/actions/jobs/${r.id}/logs`);
          if (res.ok) {
            const text = await res.text();
            c.error = firstError(text, c.step) ?? c.error;
            if (opts.logLines) c.log = logTail(text, c.step, opts.logLines);
          }
        } catch {
          // no actions:read permission, or the log has expired: keep what the check run says
        }
      }
      out.push(c);
    }
    return out;
  }

  async getChecksState(sha: string): Promise<ChecksState> {
    const runs = await this.paged(`${this.r()}/commits/${sha}/check-runs`, 500, (b) => b.check_runs);
    const status = await this.json(`${this.r()}/commits/${sha}/status`);
    const states: ChecksState[] = [];
    for (const run of runs) {
      if (run.name === GATE_CHECK) continue; // the factory's own check is a verdict, not CI
      if (run.status !== 'completed') states.push('pending');
      else if (['success', 'neutral', 'skipped'].includes(run.conclusion)) states.push('success');
      else states.push('failure');
    }
    for (const s of status.statuses ?? []) {
      if (s.context === GATE_CHECK) continue;
      states.push(s.state === 'success' ? 'success' : s.state === 'pending' ? 'pending' : 'failure');
    }
    if (!states.length) return 'none';
    if (states.includes('failure')) return 'failure';
    if (states.includes('pending')) return 'pending';
    return 'success';
  }

  async getDiff(number: number, maxBytes: number): Promise<{ diff: string; truncated: boolean }> {
    const res = await this.request(`${this.r()}/pulls/${number}`, 'application/vnd.github.diff');
    if (!res.ok) throw new Error(`GitHub ${res.status} fetching diff for #${number}`);
    const text = await res.text();
    const truncated = Buffer.byteLength(text) > maxBytes;
    return { diff: truncated ? Buffer.from(text).subarray(0, maxBytes).toString() : text, truncated };
  }

  async readFile(ref: string, path: string): Promise<string | null> {
    const res = await this.request(
      `${this.r()}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`,
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub ${res.status} reading ${path}@${ref}`);
    const body: any = await res.json();
    if (Array.isArray(body) || body.type !== 'file') return null;
    return Buffer.from(body.content, 'base64').toString('utf8');
  }

  async listPullRequests(state: 'open' | 'merged', limit: number): Promise<PullRequestSummary[]> {
    const apiState = state === 'open' ? 'open' : 'closed';
    const out: PullRequestSummary[] = [];
    for (let page = 1; out.length < limit && page <= 30; page++) {
      const items: any[] = await this.json(
        `${this.r()}/pulls?state=${apiState}&sort=updated&direction=desc&per_page=100&page=${page}`,
      );
      for (const p of items) {
        if (state === 'merged' && !p.merged_at) continue;
        out.push({
          number: p.number,
          title: p.title,
          state: p.merged_at ? 'merged' : p.state === 'open' ? 'open' : 'closed',
          mergedAt: p.merged_at ?? undefined,
          body: p.body ?? undefined,
          headSha: p.head?.sha,
        });
        if (out.length >= limit) break;
      }
      if (items.length < 100) break;
    }
    return out;
  }

  async getReviews(number: number): Promise<Review[]> {
    const items = await this.paged(`${this.r()}/pulls/${number}/reviews`);
    return items.map((r: any) => ({
      user: r.user?.login ?? 'unknown',
      state: r.state,
      submittedAt: r.submitted_at,
      commitId: r.commit_id,
    }));
  }
}

/**
 * Phase 2: the write side the task pipeline needs: open and update pull requests,
 * and check that the default branch is protected. Uses the project's push token.
 */
export class GitHubWriter {
  private apiUrl: string;
  private repo: string;
  private token: TokenLike;
  private fetchFn: FetchFn;

  constructor(opts: { apiUrl: string; repo: string; token: TokenLike; fetchFn?: FetchFn }) {
    this.apiUrl = opts.apiUrl.replace(/\/+$/, '');
    this.repo = opts.repo;
    this.token = opts.token;
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  private async call<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchFn(`${this.apiUrl}/repos/${this.repo}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'masna',
        Authorization: `Bearer ${await resolveToken(this.token)}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`GitHub ${res.status} ${method} ${path}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  }

  async createPullRequest(o: { head: string; base: string; title: string; body: string; draft: boolean }): Promise<{ number: number; url: string }> {
    const pr = await this.call('POST', '/pulls', o);
    return { number: pr.number, url: pr.html_url };
  }

  /**
   * People's feedback on a PR: inline comments, the text of submitted reviews (not approvals), and
   * comments in the PR's conversation. Bots are left out, and so is anything Masna wrote itself (its
   * comments carry a `<!-- masna:` marker, which matters when it posts with a person's token), so its
   * own replies never become feedback.
   */
  async reviewFeedback(number: number): Promise<PrComment[]> {
    const out: PrComment[] = [];
    const pages = async (path: string) => {
      const all: any[] = [];
      for (let page = 1; page <= 5; page++) {
        const items = await this.call<any[]>('GET', `${path}?per_page=100&page=${page}`);
        all.push(...items);
        if (items.length < 100) break;
      }
      return all;
    };
    const person = (x: any) => x.user?.type !== 'Bot' && Boolean(x.user?.login) && !String(x.body ?? '').includes(MASNA_MARK);
    for (const c of await pages(`/pulls/${number}/comments`)) {
      if (!person(c)) continue;
      out.push({
        id: `c${c.id}`, author: c.user.login, body: String(c.body ?? ''), file: c.path ?? undefined,
        line: c.line ?? c.original_line ?? undefined, at: c.updated_at ?? c.created_at, url: c.html_url ?? undefined,
      });
    }
    for (const r of await pages(`/pulls/${number}/reviews`)) {
      if (!person(r) || !String(r.body ?? '').trim()) continue;
      if (r.state !== 'CHANGES_REQUESTED' && r.state !== 'COMMENTED') continue;
      out.push({ id: `r${r.id}`, author: r.user.login, body: String(r.body), at: r.submitted_at, url: r.html_url ?? undefined });
    }
    for (const c of await pages(`/issues/${number}/comments`)) {
      if (!person(c) || !String(c.body ?? '').trim()) continue;
      out.push({ id: `i${c.id}`, author: c.user.login, body: String(c.body), at: c.updated_at ?? c.created_at, url: c.html_url ?? undefined });
    }
    return out;
  }

  /** Replies in the thread of an inline review comment (its numeric id). */
  async replyToReviewComment(number: number, commentId: number, body: string): Promise<void> {
    await this.call('POST', `/pulls/${number}/comments/${commentId}/replies`, { body });
  }

  /** Posts a new comment in the PR's conversation. */
  async postComment(number: number, body: string): Promise<void> {
    await this.call('POST', `/issues/${number}/comments`, { body });
  }

  /** Posts a PR comment, or edits the earlier one that holds `marker`, so a PR has one factory comment. */
  async upsertComment(number: number, marker: string, body: string): Promise<void> {
    for (let page = 1; page <= 5; page++) {
      const items = await this.call<any[]>('GET', `/issues/${number}/comments?per_page=100&page=${page}`);
      const mine = items.find((c) => String(c.body ?? '').includes(marker));
      if (mine) {
        await this.call('PATCH', `/issues/comments/${mine.id}`, { body: `${marker}\n${body}` });
        return;
      }
      if (items.length < 100) break;
    }
    await this.call('POST', `/issues/${number}/comments`, { body: `${marker}\n${body}` });
  }

  /** Whether a GitHub user can write to the repository. */
  async canWrite(login: string): Promise<boolean> {
    try {
      const r = await this.call<{ permission?: string; role_name?: string }>('GET', `/collaborators/${encodeURIComponent(login)}/permission`);
      return ['admin', 'maintain', 'write'].includes(r.permission ?? '') || ['admin', 'maintain', 'write'].includes(r.role_name ?? '');
    } catch {
      return false;
    }
  }

  async updatePullRequest(number: number, o: { body?: string; title?: string }): Promise<void> {
    await this.call('PATCH', `/pulls/${number}`, o);
  }

  /** Mark a pull request ready for review, or turn it back into a draft. REST cannot do either; GraphQL can. */
  async setDraft(number: number, draft: boolean): Promise<void> {
    const pr = await this.call<{ node_id: string; draft?: boolean }>('GET', `/pulls/${number}`);
    if (Boolean(pr.draft) === draft) return;
    const mutation = draft
      ? 'mutation($id: ID!) { convertPullRequestToDraft(input: { pullRequestId: $id }) { clientMutationId } }'
      : 'mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { clientMutationId } }';
    await this.graphql(mutation, { id: pr.node_id }, `draft change on #${number}`);
  }

  /**
   * Resolves the review threads that hold these inline comments (numeric ids), when they are still open.
   * REST cannot resolve a thread; GraphQL can. Returns how many threads it resolved.
   */
  async resolveReviewThreads(number: number, commentIds: number[]): Promise<number> {
    if (!commentIds.length) return 0;
    const [owner, name] = this.repo.split('/');
    const want = new Set(commentIds);
    const query = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { reviewThreads(first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { id isResolved comments(first: 100) { nodes { databaseId } } }
  } } } }`;
    const open: string[] = [];
    let after: string | null = null;
    for (let page = 0; page < 5; page++) {
      const data: any = await this.graphql(query, { owner, name, number, after }, `review threads of #${number}`);
      const threads = data?.repository?.pullRequest?.reviewThreads;
      for (const t of threads?.nodes ?? []) {
        if (!t.isResolved && (t.comments?.nodes ?? []).some((c: any) => want.has(c.databaseId))) open.push(t.id);
      }
      if (!threads?.pageInfo?.hasNextPage) break;
      after = threads.pageInfo.endCursor;
    }
    for (const id of open) {
      await this.graphql('mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { isResolved } } }', { id }, `resolving a thread on #${number}`);
    }
    return open.length;
  }

  private async graphql(query: string, variables: Record<string, unknown>, what: string): Promise<any> {
    // github.com: api.github.com/graphql; GitHub Enterprise Server: <host>/api/graphql next to /api/v3.
    const url = /\/api\/v3$/.test(this.apiUrl) ? this.apiUrl.replace(/\/v3$/, '/graphql') : `${this.apiUrl}/graphql`;
    const res = await this.fetchFn(url, {
      method: 'POST',
      headers: { 'User-Agent': 'masna', Authorization: `Bearer ${await resolveToken(this.token)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error(`GitHub ${res.status} GraphQL ${what}: ${(await res.text()).slice(0, 200)}`);
    const json = (await res.json()) as { data?: unknown; errors?: { message: string }[] };
    if (json.errors?.length) throw new Error(`GitHub GraphQL ${what}: ${json.errors.map((e) => e.message).join('; ').slice(0, 200)}`);
    return json.data;
  }

  /** True when the branch has branch protection or a ruleset (GitHub reports both as `protected`). */
  async branchProtected(branch: string): Promise<boolean> {
    const b = await this.call('GET', `/branches/${encodeURIComponent(branch)}`);
    return Boolean(b.protected);
  }
}

/** Every comment Masna writes on GitHub starts its hidden marker with this. */
export const MASNA_MARK = '<!-- masna:';

/** A link to a commit. */
export function commitUrl(apiUrl: string, repo: string, sha: string): string {
  return `${webBase(apiUrl)}/${repo}/commit/${sha}`;
}

/** The web address of a GitHub instance, from its API address (github.com or GitHub Enterprise). */
function webBase(apiUrl: string): string {
  const u = new URL(apiUrl);
  return u.hostname === 'api.github.com' ? 'https://github.com' : `${u.protocol}//${u.host}`;
}

/** A link to a file (and optionally a line range) at a commit. */
export function blobUrl(apiUrl: string, repo: string, ref: string, path: string, lines?: [number, number]): string {
  const anchor = lines ? `#L${lines[0]}-L${lines[1]}` : '';
  return `${webBase(apiUrl)}/${repo}/blob/${ref}/${path.split('/').map(encodeURIComponent).join('/')}${anchor}`;
}

/** An image on the masna/proof branch, as GitHub shows it to anyone who can see the repo. */
export function proofImageUrl(apiUrl: string, repo: string, path: string): string {
  return `${blobUrl(apiUrl, repo, PROOF_BRANCH, path)}?raw=true`;
}
