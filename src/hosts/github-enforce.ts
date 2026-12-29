// The write side of enforce mode: post the required check, read branch rules and
// reviews, and merge / queue / arm auto-merge. Signs in as the project's GitHub App
// or with a token, both named by env var.

import { githubFetch } from './request.ts';
import { enforceSettings, GATE_CHECK, type EnforceIdentity, type MergeMethod, type ProjectConfig } from '../config.ts';
import type { CheckResult, CheckRunInfo, ReviewInfo, StatusInfo } from '../enforce/check.ts';
import type { BranchRules } from '../enforce/protection.ts';

import type { FetchFn } from './github.ts';
import { appTokens, githubAccess } from './identity.ts';

export interface PrMergeState {
  mergeable: boolean | null;
  behind: boolean;
  nodeId: string;
  fromFork: boolean;
  headSha: string;
  /** Merged or closed already: there is nothing left to merge. */
  closed?: boolean;
}

/** A pull request as the post-merge watch needs it. */
export interface PullInfo {
  title: string;
  author: string;
  authorIsBot: boolean;
  mergedBy: string | null;
  /** The commit the merge put on the base branch; null until merged. */
  mergeSha: string | null;
  mergedAt: string | null;
  commits: number;
  state: 'open' | 'merged' | 'closed';
  headSha: string;
}

/** A PR's branches, as the branch cleanup after a merge needs them. */
export interface PrBranch {
  /** The head branch's name (in the fork, for a PR from a fork). */
  head: string;
  base: string;
  headSha: string;
  fromFork: boolean;
  state: 'open' | 'merged' | 'closed';
  author: string;
}

/** A branch of the repository: its tip, and whether rules keep it from being deleted. */
export interface BranchState {
  sha: string;
  /** Classic protection, or a ruleset with a deletion rule. */
  protected: boolean;
}

export interface EnforceClient {
  identity: EnforceIdentity;
  /** The token this client calls GitHub with, for git over HTTPS (pushing a revert branch). */
  gitToken(): Promise<string>;
  pullInfo(pr: number): Promise<PullInfo>;
  commitParents(sha: string): Promise<string[]>;
  branchTip(branch: string): Promise<string>;
  /** The commit on `branch` (among its 30 newest) whose first parent is `sha`, or null. */
  firstParentChild(branch: string, sha: string): Promise<string | null>;
  /** Merged PRs that brought this commit in. */
  prsForCommit(sha: string): Promise<number[]>;
  /** Re-runs a GitHub Actions run's failed jobs. False when not allowed (no actions: write) or the run is gone. */
  rerunFailedJobs(runId: number): Promise<boolean>;
  openPullRequest(o: { head: string; base: string; title: string; body: string }): Promise<{ number: number; url: string }>;
  /** The open pull request whose head is this branch of the repo, if any. */
  openPrFor(branch: string): Promise<{ number: number; url: string } | null>;
  /** Asks people to review; bots are left out, and people GitHub will not accept are skipped. */
  requestReviewers(pr: number, logins: string[]): Promise<void>;
  closePullRequest(pr: number): Promise<void>;
  login(): Promise<string>;
  appId(): Promise<number | null>;
  /** Whether the identity may re-run Actions workflows: true/false for an App, null when it cannot be told (a token). */
  actionsWrite(): Promise<boolean | null>;
  postCheck(sha: string, r: CheckResult, detailsUrl?: string): Promise<string>;
  checkRuns(sha: string): Promise<CheckRunInfo[]>;
  statuses(sha: string): Promise<StatusInfo[]>;
  reviews(pr: number): Promise<ReviewInfo[]>;
  canWrite(login: string): Promise<boolean>;
  teamMembers(org: string, team: string): Promise<string[]>;
  readFile(ref: string, path: string): Promise<string | null>;
  branchRules(branch: string): Promise<BranchRules>;
  mergeable(pr: number): Promise<PrMergeState>;
  merge(pr: number, sha: string, method: MergeMethod): Promise<{ merged: boolean; message: string }>;
  updateBranch(pr: number, expectedHeadSha: string): Promise<boolean>;
  enqueue(nodeId: string, expectedHeadOid: string): Promise<void>;
  dequeue(nodeId: string): Promise<void>;
  enableAutoMerge(nodeId: string, method: MergeMethod, expectedHeadOid: string): Promise<void>;
  disableAutoMerge(nodeId: string): Promise<void>;
  queueEntries(branch: string): Promise<{ pr: number; headSha: string; groupSha: string | null }[]>;
  comment(pr: number, body: string): Promise<void>;
  /** The PR's head and base branches. */
  prBranch(pr: number): Promise<PrBranch>;
  /** The branch's tip and protection; null when the branch does not exist. */
  branchState(branch: string): Promise<BranchState | null>;
  /** Open PRs of this repository whose head, or whose base, is this branch. */
  openPrsOn(branch: string): Promise<{ asHead: number[]; asBase: number[] }>;
  /** Points an open PR at another base branch. */
  retargetPr(pr: number, base: string): Promise<void>;
  /** Deletes a branch. gone: it was not there; otherwise refused with GitHub's message. */
  deleteBranch(branch: string): Promise<{ deleted: boolean; gone: boolean; message: string }>;
  /** Creates a branch at a commit (Restore). exists: a branch of that name is already there. */
  createBranch(branch: string, sha: string): Promise<{ created: boolean; exists: boolean; message: string }>;
  /** Whether the repository's own "Automatically delete head branches" setting is on. */
  autoDeletesBranches(): Promise<boolean>;
  /**
   * True only when `head` is a merge whose first parent is `from` and whose second parent is on the
   * default branch, and no file differs from both sides: every change came either from the approved
   * commit or from the default branch. Anything else (another branch, edits in the merge) is false.
   */
  baseOnlyUpdate(from: string, head: string, defaultBranch: string): Promise<boolean>;
}

/** The newest pull request from a branch, open or not. */
export interface BranchPr {
  number: number;
  url: string;
  state: 'open' | 'merged' | 'closed';
}

/** What adding one file to a repo through a pull request needs (setup/policy-pr.ts). */
export interface FilePrClient extends Pick<EnforceClient, 'branchTip' | 'createBranch' | 'deleteBranch' | 'openPullRequest'> {
  defaultBranch(): Promise<string>;
  /** The names in the repo's root folder. */
  rootNames(ref: string): Promise<string[]>;
  /** A file's exact text and its blob; null when there is none. Refuses a file that is not plain text. */
  fileAt(ref: string, path: string): Promise<{ text: string; blob: string } | null>;
  /** The branch's open pull request, else its newest one. */
  prFor(branch: string): Promise<BranchPr | null>;
  /** Points an existing branch at another commit, whatever it held. */
  resetBranch(branch: string, sha: string): Promise<void>;
  /** Commits one file to a branch. `blob`: the file it replaces. */
  putFile(o: { branch: string; path: string; text: string; blob?: string; message: string }): Promise<void>;
}

class GitHubEnforceClient implements EnforceClient, FilePrClient {
  private writers = new Map<string, boolean>();
  readonly identity: EnforceIdentity;
  private o: { apiUrl: string; repo: string; fetch: FetchFn; token: () => Promise<string>; appIdValue: number | null; slug?: () => Promise<string>; permissions?: () => Promise<Record<string, string>> };

  constructor(identity: EnforceIdentity, o: GitHubEnforceClient['o']) {
    this.identity = identity;
    this.o = o;
  }

  private async req(method: string, path: string, body?: unknown, accept = 'application/vnd.github+json'): Promise<{ status: number; body: any; text: string }> {
    const res = await githubFetch(this.o.fetch, path.startsWith('http') ? path : `${this.o.apiUrl}${path}`, {
      method,
      headers: {
        Accept: accept,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'masna',
        Authorization: `Bearer ${await this.o.token()}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    return { status: res.status, body: parsed, text };
  }

  private async ok(method: string, path: string, body?: unknown): Promise<any> {
    const r = await this.req(method, path, body);
    if (r.status >= 300) throw new Error(`GitHub ${r.status} ${method} ${path}: ${r.text.slice(0, 200)}`);
    return r.body;
  }

  private r(path = ''): string {
    return `/repos/${this.o.repo}${path}`;
  }

  private async graphql(query: string, variables: Record<string, unknown>): Promise<any> {
    // github.com: api.github.com/graphql; GitHub Enterprise Server: <host>/api/graphql next to /api/v3.
    const url = /\/api\/v3$/.test(this.o.apiUrl) ? this.o.apiUrl.replace(/\/v3$/, '/graphql') : `${this.o.apiUrl}/graphql`;
    const r = await this.ok('POST', url, { query, variables });
    if (r?.errors?.length) throw new Error(`GitHub GraphQL: ${r.errors.map((e: any) => e.message).join('; ')}`);
    return r?.data;
  }

  async login(): Promise<string> {
    if (this.identity === 'app') return `${await this.o.slug!()}[bot]`;
    return (await this.ok('GET', '/user')).login;
  }

  async appId(): Promise<number | null> {
    return this.o.appIdValue;
  }

  async actionsWrite(): Promise<boolean | null> {
    if (!this.o.permissions) return null;
    return (await this.o.permissions()).actions === 'write';
  }

  async postCheck(sha: string, r: CheckResult, detailsUrl?: string): Promise<string> {
    if (this.identity === 'app') {
      const done = r.state !== 'pending';
      const run = await this.ok('POST', this.r('/check-runs'), {
        name: GATE_CHECK,
        head_sha: sha,
        status: done ? 'completed' : 'in_progress',
        ...(done ? { conclusion: r.state } : {}),
        ...(detailsUrl ? { details_url: detailsUrl } : {}),
        output: { title: r.title.slice(0, 250), summary: r.summary.slice(0, 60_000) },
      });
      return String(run.id);
    }
    await this.ok('POST', this.r(`/statuses/${sha}`), {
      state: r.state,
      context: GATE_CHECK,
      description: r.title.slice(0, 140),
      ...(detailsUrl ? { target_url: detailsUrl } : {}),
    });
    return GATE_CHECK;
  }

  async checkRuns(sha: string): Promise<CheckRunInfo[]> {
    const b = await this.ok('GET', this.r(`/commits/${sha}/check-runs?per_page=100`));
    return (b.check_runs ?? []).map((c: any) => ({ name: c.name, status: c.status, conclusion: c.conclusion, id: c.id, appId: c.app?.id, ...(c.details_url ? { detailsUrl: c.details_url } : {}) }));
  }

  async statuses(sha: string): Promise<StatusInfo[]> {
    const b = await this.ok('GET', this.r(`/commits/${sha}/status`));
    return (b.statuses ?? []).map((s: any) => ({ context: s.context, state: s.state }));
  }

  async reviews(pr: number): Promise<ReviewInfo[]> {
    const b: any[] = [];
    for (let page = 1; page <= 30; page++) {
      const got = await this.ok('GET', this.r(`/pulls/${pr}/reviews?per_page=100&page=${page}`));
      b.push(...got);
      if (got.length < 100) break;
    }
    return b.map((x: any) => ({ user: x.user?.login ?? '', state: x.state, commitId: x.commit_id, submittedAt: x.submitted_at ?? '', isBot: x.user?.type === 'Bot' }));
  }

  async canWrite(login: string): Promise<boolean> {
    const key = login.toLowerCase();
    if (!this.writers.has(key)) {
      const r = await this.req('GET', this.r(`/collaborators/${encodeURIComponent(login)}/permission`));
      this.writers.set(key, r.status === 200 && ['admin', 'maintain', 'write'].includes(r.body?.permission ?? r.body?.role_name));
    }
    return this.writers.get(key)!;
  }

  async teamMembers(org: string, team: string): Promise<string[]> {
    const r = await this.req('GET', `/orgs/${org}/teams/${team}/members?per_page=100`);
    if (r.status !== 200) throw new Error(`cannot read members of team ${org}/${team} (${r.status}); the identity needs Members: read`);
    return r.body.map((m: any) => m.login);
  }

  async readFile(ref: string, path: string): Promise<string | null> {
    const r = await this.req('GET', this.r(`/contents/${path}?ref=${encodeURIComponent(ref)}`), undefined, 'application/vnd.github.raw+json');
    if (r.status === 404) return null;
    if (r.status !== 200) throw new Error(`GitHub ${r.status} reading ${path}`);
    return r.text;
  }

  async branchRules(branch: string): Promise<BranchRules> {
    const out: BranchRules = { requiredChecks: [], requiredReviews: 0, strict: false, mergeQueue: false, allowAutoMerge: false, readable: { classic: true } };
    const add = (context: string, appId: number | null | undefined) => {
      if (!out.requiredChecks.some((c) => c.context === context && c.appId === (appId ?? null))) out.requiredChecks.push({ context, appId: appId ?? null });
    };
    // A plan without rulesets (private repo, free plan) answers 403: that branch has no ruleset rules.
    const rulesets = await this.req('GET', this.r(`/rules/branches/${encodeURIComponent(branch)}`));
    if (rulesets.status >= 300 && rulesets.status !== 403 && rulesets.status !== 404) throw new Error(`GitHub ${rulesets.status} GET rules: ${rulesets.text.slice(0, 200)}`);
    for (const rule of (rulesets.status < 300 ? rulesets.body : null) ?? []) {
      const p = rule.parameters ?? {};
      if (rule.type === 'required_status_checks') {
        for (const c of p.required_status_checks ?? []) add(c.context, c.integration_id);
        out.strict ||= Boolean(p.strict_required_status_checks_policy);
      } else if (rule.type === 'pull_request') out.requiredReviews = Math.max(out.requiredReviews, Number(p.required_approving_review_count ?? 0));
      else if (rule.type === 'merge_queue') out.mergeQueue = true;
    }
    const classic = await this.req('GET', this.r(`/branches/${encodeURIComponent(branch)}/protection`));
    if (classic.status === 200) {
      const sc = classic.body.required_status_checks;
      if (sc) {
        out.strict ||= Boolean(sc.strict);
        for (const c of sc.checks ?? (sc.contexts ?? []).map((context: string) => ({ context }))) add(c.context, c.app_id);
      }
      const rv = classic.body.required_pull_request_reviews;
      if (rv) out.requiredReviews = Math.max(out.requiredReviews, Number(rv.required_approving_review_count ?? 1));
    } else if (classic.status !== 404) out.readable.classic = false;
    out.allowAutoMerge = Boolean((await this.ok('GET', this.r())).allow_auto_merge);
    return out;
  }

  async mergeable(pr: number): Promise<PrMergeState> {
    const b = await this.ok('GET', this.r(`/pulls/${pr}`));
    return {
      mergeable: b.mergeable ?? null,
      behind: b.mergeable_state === 'behind',
      nodeId: b.node_id,
      fromFork: (b.head?.repo?.full_name ?? '').toLowerCase() !== this.o.repo.toLowerCase(),
      headSha: b.head?.sha,
      ...(b.state === 'closed' ? { closed: true } : {}),
    };
  }

  async merge(pr: number, sha: string, method: MergeMethod): Promise<{ merged: boolean; message: string }> {
    const r = await this.req('PUT', this.r(`/pulls/${pr}/merge`), { sha, merge_method: method });
    if (r.status === 200) return { merged: Boolean(r.body?.merged), message: r.body?.message ?? '' };
    if ([405, 409, 422].includes(r.status)) return { merged: false, message: r.body?.message ?? r.text.slice(0, 200) };
    throw new Error(`GitHub ${r.status} merging #${pr}: ${r.text.slice(0, 200)}`);
  }

  async updateBranch(pr: number, expectedHeadSha: string): Promise<boolean> {
    const r = await this.req('PUT', this.r(`/pulls/${pr}/update-branch`), { expected_head_sha: expectedHeadSha });
    return r.status === 202;
  }

  async enqueue(nodeId: string, expectedHeadOid: string): Promise<void> {
    await this.graphql('mutation($id: ID!, $oid: GitObjectID) { enqueuePullRequest(input: { pullRequestId: $id, expectedHeadOid: $oid }) { clientMutationId } }', { id: nodeId, oid: expectedHeadOid });
  }

  async dequeue(nodeId: string): Promise<void> {
    await this.graphql('mutation($id: ID!) { dequeuePullRequest(input: { id: $id }) { clientMutationId } }', { id: nodeId });
  }

  async enableAutoMerge(nodeId: string, method: MergeMethod, expectedHeadOid: string): Promise<void> {
    await this.graphql(
      'mutation($id: ID!, $method: PullRequestMergeMethod, $oid: GitObjectID) { enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $method, expectedHeadOid: $oid }) { clientMutationId } }',
      { id: nodeId, method: method.toUpperCase(), oid: expectedHeadOid },
    );
  }

  async disableAutoMerge(nodeId: string): Promise<void> {
    await this.graphql('mutation($id: ID!) { disablePullRequestAutoMerge(input: { pullRequestId: $id }) { clientMutationId } }', { id: nodeId });
  }

  async queueEntries(branch: string): Promise<{ pr: number; headSha: string; groupSha: string | null }[]> {
    const [owner, name] = this.o.repo.split('/');
    const d = await this.graphql(
      'query($owner: String!, $name: String!, $branch: String!) { repository(owner: $owner, name: $name) { mergeQueue(branch: $branch) { entries(first: 100) { nodes { pullRequest { number headRefOid } headCommit { oid } } } } } }',
      { owner, name, branch },
    );
    return (d?.repository?.mergeQueue?.entries?.nodes ?? []).map((n: any) => ({ pr: n.pullRequest.number, headSha: n.pullRequest.headRefOid, groupSha: n.headCommit?.oid ?? null }));
  }

  async baseOnlyUpdate(from: string, head: string, defaultBranch: string): Promise<boolean> {
    const parents: string[] = ((await this.ok('GET', this.r(`/commits/${head}`))).parents ?? []).map((x: any) => x.sha);
    if (parents.length !== 2 || parents[0] !== from) return false;
    const base = parents[1];
    const onDefault = await this.ok('GET', this.r(`/compare/${encodeURIComponent(defaultBranch)}...${base}`));
    if (onDefault.status !== 'identical' && onDefault.status !== 'behind') return false;
    // compare A...B diffs from merge-base(A, B); both parents are ancestors of head, so these are exact.
    const files = async (a: string) => {
      const list: string[] = ((await this.ok('GET', this.r(`/compare/${a}...${head}`))).files ?? []).map((f: any) => f.filename);
      return list.length >= 300 ? null : new Set(list); // GitHub stops listing at 300: fail closed
    };
    const fromApproved = await files(from);
    const fromBase = await files(base);
    if (!fromApproved || !fromBase) return false;
    for (const f of fromApproved) if (fromBase.has(f)) return false; // differs from both sides
    return true;
  }

  async comment(pr: number, body: string): Promise<void> {
    await this.ok('POST', this.r(`/issues/${pr}/comments`), { body });
  }

  async gitToken(): Promise<string> {
    return this.o.token();
  }

  async prBranch(pr: number): Promise<PrBranch> {
    const b = await this.ok('GET', this.r(`/pulls/${pr}`));
    return {
      head: String(b.head?.ref ?? ''),
      base: String(b.base?.ref ?? ''),
      headSha: String(b.head?.sha ?? ''),
      fromFork: (b.head?.repo?.full_name ?? '').toLowerCase() !== this.o.repo.toLowerCase(),
      state: b.merged_at ? 'merged' : b.state === 'open' ? 'open' : 'closed',
      author: String(b.user?.login ?? ''),
    };
  }

  async branchState(branch: string): Promise<BranchState | null> {
    const r = await this.req('GET', this.r(`/branches/${encodeURIComponent(branch)}`));
    if (r.status === 404) return null;
    if (r.status >= 300) throw new Error(`GitHub ${r.status} reading branch ${branch}: ${r.text.slice(0, 200)}`);
    let blocked = Boolean(r.body?.protected);
    if (!blocked) {
      // Rulesets: the rules in force on this branch. Unreadable (old GitHub Enterprise): GitHub still refuses the delete.
      const rules = await this.req('GET', this.r(`/rules/branches/${encodeURIComponent(branch)}`));
      if (rules.status === 200 && Array.isArray(rules.body)) blocked = rules.body.some((x: any) => x?.type === 'deletion');
    }
    return { sha: String(r.body?.commit?.sha ?? ''), protected: blocked };
  }

  async openPrsOn(branch: string): Promise<{ asHead: number[]; asBase: number[] }> {
    const owner = this.o.repo.split('/')[0];
    const list = async (q: string) => ((await this.ok('GET', this.r(`/pulls?state=open&per_page=100&${q}`))) ?? []).map((p: any) => Number(p.number));
    return { asHead: await list(`head=${encodeURIComponent(`${owner}:${branch}`)}`), asBase: await list(`base=${encodeURIComponent(branch)}`) };
  }

  async retargetPr(pr: number, base: string): Promise<void> {
    await this.ok('PATCH', this.r(`/pulls/${pr}`), { base });
  }

  async deleteBranch(branch: string): Promise<{ deleted: boolean; gone: boolean; message: string }> {
    const r = await this.req('DELETE', this.r(`/git/refs/heads/${branch.split('/').map(encodeURIComponent).join('/')}`));
    if (r.status === 204) return { deleted: true, gone: false, message: '' };
    const message = String(r.body?.message ?? r.text.slice(0, 200));
    if (r.status === 404 || (r.status === 422 && /does not exist/i.test(message))) return { deleted: false, gone: true, message };
    if ([403, 409, 422].includes(r.status)) return { deleted: false, gone: false, message };
    throw new Error(`GitHub ${r.status} deleting branch ${branch}: ${message}`);
  }

  async createBranch(branch: string, sha: string): Promise<{ created: boolean; exists: boolean; message: string }> {
    const r = await this.req('POST', this.r('/git/refs'), { ref: `refs/heads/${branch}`, sha });
    if (r.status === 201) return { created: true, exists: false, message: '' };
    const message = String(r.body?.message ?? r.text.slice(0, 200));
    if (r.status === 422 && /already exists/i.test(message)) return { created: false, exists: true, message };
    if ([403, 404, 409, 422].includes(r.status)) return { created: false, exists: false, message };
    throw new Error(`GitHub ${r.status} creating branch ${branch}: ${message}`);
  }

  async autoDeletesBranches(): Promise<boolean> {
    return Boolean((await this.ok('GET', this.r())).delete_branch_on_merge);
  }

  async pullInfo(pr: number): Promise<PullInfo> {
    const b = await this.ok('GET', this.r(`/pulls/${pr}`));
    const merged = Boolean(b.merged_at);
    return {
      title: String(b.title ?? ''),
      author: String(b.user?.login ?? ''),
      authorIsBot: b.user?.type === 'Bot' || /\[bot\]$/.test(String(b.user?.login ?? '')),
      mergedBy: b.merged_by?.login ?? null,
      mergeSha: merged ? (b.merge_commit_sha ?? null) : null,
      mergedAt: b.merged_at ?? null,
      commits: Number(b.commits ?? 1),
      state: merged ? 'merged' : b.state === 'open' ? 'open' : 'closed',
      headSha: String(b.head?.sha ?? ''),
    };
  }

  async commitParents(sha: string): Promise<string[]> {
    return ((await this.ok('GET', this.r(`/commits/${sha}`))).parents ?? []).map((p: any) => String(p.sha));
  }

  async branchTip(branch: string): Promise<string> {
    return String((await this.ok('GET', this.r(`/branches/${encodeURIComponent(branch)}`))).commit.sha);
  }

  async firstParentChild(branch: string, sha: string): Promise<string | null> {
    const list: any[] = await this.ok('GET', this.r(`/commits?sha=${encodeURIComponent(branch)}&per_page=30`));
    return list.find((c) => c.parents?.[0]?.sha === sha)?.sha ?? null;
  }

  async prsForCommit(sha: string): Promise<number[]> {
    const list: any[] = await this.ok('GET', this.r(`/commits/${sha}/pulls`));
    return list.filter((p) => p.merged_at).map((p) => Number(p.number));
  }

  async rerunFailedJobs(runId: number): Promise<boolean> {
    const r = await this.req('POST', this.r(`/actions/runs/${runId}/rerun-failed-jobs`));
    if (r.status === 403 || r.status === 404) return false;
    if (r.status >= 300) throw new Error(`GitHub ${r.status} re-running run ${runId}: ${r.text.slice(0, 200)}`);
    return true;
  }

  async openPullRequest(o: { head: string; base: string; title: string; body: string }): Promise<{ number: number; url: string }> {
    const b = await this.ok('POST', this.r('/pulls'), { head: o.head, base: o.base, title: o.title, body: o.body });
    return { number: Number(b.number), url: String(b.html_url) };
  }

  async openPrFor(branch: string): Promise<{ number: number; url: string } | null> {
    const owner = this.o.repo.split('/')[0];
    const list = await this.ok('GET', this.r(`/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`));
    const b = (list ?? [])[0];
    return b ? { number: Number(b.number), url: String(b.html_url) } : null;
  }

  async defaultBranch(): Promise<string> {
    return String((await this.ok('GET', this.r())).default_branch);
  }

  private file(path: string): string {
    return this.r(`/contents/${path.split('/').map(encodeURIComponent).join('/')}`);
  }

  async rootNames(ref: string): Promise<string[]> {
    const list = await this.ok('GET', this.r(`/contents?ref=${encodeURIComponent(ref)}`));
    return (Array.isArray(list) ? list : []).map((f: any) => String(f.name));
  }

  async fileAt(ref: string, path: string): Promise<{ text: string; blob: string } | null> {
    const at = `${this.file(path)}?ref=${encodeURIComponent(ref)}`;
    const r = await this.req('GET', at);
    if (r.status === 404) return null;
    if (r.status >= 300) throw new Error(`GitHub ${r.status} GET ${at}: ${r.text.slice(0, 200)}`);
    const bytes = Buffer.from(String(r.body?.content ?? ''), 'base64');
    const text = bytes.toString('utf8');
    // Links, folders and files over 1 MB come without their text.
    if (r.body?.type !== 'file' || r.body.encoding !== 'base64' || !Buffer.from(text, 'utf8').equals(bytes)) throw new Error(`${path} is not a plain text file`);
    return { text, blob: String(r.body.sha) };
  }

  async prFor(branch: string): Promise<BranchPr | null> {
    const owner = this.o.repo.split('/')[0];
    const list: any[] = (await this.ok('GET', this.r(`/pulls?state=all&sort=created&direction=desc&per_page=100&head=${encodeURIComponent(`${owner}:${branch}`)}`))) ?? [];
    const b = list.find((p) => p.state === 'open') ?? list[0];
    return b ? { number: Number(b.number), url: String(b.html_url), state: b.state === 'open' ? 'open' : b.merged_at ? 'merged' : 'closed' } : null;
  }

  async resetBranch(branch: string, sha: string): Promise<void> {
    await this.ok('PATCH', this.r(`/git/refs/heads/${branch.split('/').map(encodeURIComponent).join('/')}`), { sha, force: true });
  }

  async putFile(o: { branch: string; path: string; text: string; blob?: string; message: string }): Promise<void> {
    await this.ok('PUT', this.file(o.path), { branch: o.branch, message: o.message, content: Buffer.from(o.text, 'utf8').toString('base64'), ...(o.blob ? { sha: o.blob } : {}) });
  }

  async requestReviewers(pr: number, logins: string[]): Promise<void> {
    const people = [...new Set(logins.filter((l) => l && !/\[bot\]$/.test(l)))];
    if (!people.length) return;
    const r = await this.req('POST', this.r(`/pulls/${pr}/requested_reviewers`), { reviewers: people });
    if (r.status === 422) return; // not a collaborator, or the PR author: GitHub refuses; the comment still names them
    if (r.status >= 300) throw new Error(`GitHub ${r.status} requesting reviewers on #${pr}: ${r.text.slice(0, 200)}`);
  }

  async closePullRequest(pr: number): Promise<void> {
    await this.ok('PATCH', this.r(`/pulls/${pr}`), { state: 'closed' });
  }
}

/** The project's enforce client. Throws naming the env var that is missing. */
export function enforceClientFor(p: ProjectConfig, env: Record<string, string | undefined> = process.env, fetchFn: FetchFn = fetch): EnforceClient {
  const s = enforceSettings(p);
  const apiUrl = p.apiUrl.replace(/\/+$/, '');
  const need = (name: string) => env[name] || (() => { throw new Error(`${name} is not set (the ${s.identity === 'app' ? 'GitHub App' : 'enforce token'} for ${p.id})`); })();
  if (s.identity === 'app') {
    const appId = need(s.appIdEnv);
    need(s.appKeyEnv);
    // Shared with every other GitHub client, so the factory's App mints one installation token per repo.
    const tokens = appTokens(apiUrl, env, fetchFn, { idEnv: s.appIdEnv, keyEnv: s.appKeyEnv })!;
    return new GitHubEnforceClient('app', { apiUrl, repo: p.repo, fetch: fetchFn, token: () => tokens.token(p.repo), appIdValue: Number(appId), slug: () => tokens.slug(), permissions: () => tokens.permissions(p.repo) });
  }
  const token = need(s.tokenEnv ?? 'token_env');
  return new GitHubEnforceClient('token', { apiUrl, repo: p.repo, fetch: fetchFn, token: async () => token, appIdValue: null });
}

/** Signs in the way the project pushes: Masna's GitHub App, else its push token. Null when it has neither. */
export async function filePrClientFor(p: ProjectConfig, env: Record<string, string | undefined> = process.env, fetchFn: FetchFn = fetch): Promise<(FilePrClient & Pick<EnforceClient, 'closePullRequest'>) | null> {
  const access = githubAccess(p, env, fetchFn);
  if (!(await access.token('push'))) return null;
  return new GitHubEnforceClient(access.via === 'app' ? 'app' : 'token', { apiUrl: p.apiUrl.replace(/\/+$/, ''), repo: p.repo, fetch: fetchFn, token: async () => (await access.token('push')) ?? '', appIdValue: null });
}
