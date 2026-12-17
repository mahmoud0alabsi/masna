// Advisory reporter: posts the gate's verdict back to the PR so people see it
// where they work. Never blocks and never merges:
//  - comment:   one comment per PR, edited in place on every new verdict.
//  - check_run: a neutral check run on the head commit (needs a GitHub App token).
// Uses its OWN write token, separate from the read token the gate uses.

import { resolveToken, type TokenLike } from './hosts/github.ts';
import type { AdvisoryChannel, ProjectConfig } from './config.ts';
import type { GateDecision } from './gate.ts';
import type { Ledger } from './ledger.ts';

export const COMMENT_MARKER = '<!-- software-factory:gate -->';
const CHECK_NAME = 'factory/gate';

const LABEL: Record<string, string> = {
  would_auto_merge: '✅ Would auto-merge',
  needs_human: '👤 Needs human review',
  blocked: '⛔ Blocked (CI failing)',
  pending: '⏳ Waiting for CI',
  not_ready: '· Not ready',
};

export function renderComment(d: GateDecision, dashboardUrl?: string): string {
  const lines = [
    COMMENT_MARKER,
    `### Software factory gate: ${LABEL[d.verdict] ?? d.verdict}`,
    '',
    `**Risk tier:** \`${d.finalTier}\`${d.llm ? ` (rules: \`${d.deterministicTier}\`, AI classifier: \`${d.llm.tier}\`)` : ''}`,
    '',
    '**Why:**',
    // Reasons can quote PR content: strip HTML and break @mentions so the comment can't ping people or inject markup.
    ...d.reasons.map((r) => `- ${r.replace(/[<>]/g, '').replace(/@/g, '@​')}`),
  ];
  if (d.tripwires.length) lines.push('', `**Tripwires:** ${d.tripwires.map((t) => `\`${t}\``).join(', ')}`);
  lines.push(
    '',
    `<sub>Advisory only: this does not block or merge. Commit \`${d.headSha.slice(0, 8)}\` · policy \`${d.policyHash}\` from \`${d.policySource}\`` +
      (dashboardUrl ? ` · [details](${dashboardUrl}/p/${d.project}/prs/${d.prNumber})` : '') +
      '</sub>',
  );
  return lines.join('\n');
}

export class GitHubReporter {
  private apiUrl: string;
  private repo: string;
  private token: TokenLike;
  private fetchFn: typeof fetch;

  constructor(opts: { apiUrl: string; repo: string; token: TokenLike; fetchFn?: typeof fetch }) {
    this.apiUrl = opts.apiUrl.replace(/\/+$/, '');
    this.repo = opts.repo;
    this.token = opts.token;
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  private async call(method: string, path: string, body?: unknown): Promise<any> {
    const res = await this.fetchFn(`${this.apiUrl}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${await resolveToken(this.token)}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'software-factory',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`GitHub ${res.status} ${method} ${path}: ${(await res.text()).slice(0, 200)}`);
    return res.status === 204 ? null : res.json();
  }

  /** Finds our existing comment (e.g. after a database reset) by its hidden marker. */
  async findComment(pr: number): Promise<string | null> {
    for (let page = 1; page <= 10; page++) {
      const items: any[] = await this.call('GET', `/repos/${this.repo}/issues/${pr}/comments?per_page=100&page=${page}`);
      const hit = items.find((c) => typeof c.body === 'string' && c.body.startsWith(COMMENT_MARKER));
      if (hit) return String(hit.id);
      if (items.length < 100) break;
    }
    return null;
  }

  async upsertComment(pr: number, body: string, existingId?: string | null): Promise<string> {
    const id = existingId ?? (await this.findComment(pr));
    if (id) {
      try {
        await this.call('PATCH', `/repos/${this.repo}/issues/comments/${id}`, { body });
        return id;
      } catch (e) {
        if (!/GitHub 404/.test((e as Error).message)) throw e; // deleted by someone: post a new one
      }
    }
    const created = await this.call('POST', `/repos/${this.repo}/issues/${pr}/comments`, { body });
    return String(created.id);
  }

  async createCheckRun(d: GateDecision, summary: string): Promise<string> {
    const run = await this.call('POST', `/repos/${this.repo}/check-runs`, {
      name: CHECK_NAME,
      head_sha: d.headSha,
      status: 'completed',
      conclusion: 'neutral', // advisory: never success/failure, so it can't satisfy or block a required check
      output: { title: LABEL[d.verdict] ?? d.verdict, summary },
    });
    return String(run.id);
  }
}

/**
 * Posts the decision if the project is in advisory mode and something changed
 * (new commit or new verdict). Returns what happened, for logs and the dashboard.
 */
export async function reportDecision(opts: {
  project: ProjectConfig;
  decision: GateDecision;
  ledger: Ledger;
  reporter: Pick<GitHubReporter, 'upsertComment' | 'createCheckRun'>;
  dashboardUrl?: string;
}): Promise<'skipped' | 'unchanged' | 'posted'> {
  const { project, decision: d, ledger, reporter } = opts;
  if (project.mode !== 'advisory') return 'skipped';
  const channel: AdvisoryChannel = project.advisoryChannel;
  const prev = await ledger.getReport(project.id, d.prNumber, channel);
  if (prev && prev.headSha === d.headSha && prev.verdict === d.verdict) return 'unchanged';

  const body = renderComment(d, opts.dashboardUrl);
  const externalId =
    channel === 'comment'
      ? await reporter.upsertComment(d.prNumber, body, prev?.externalId)
      : await reporter.createCheckRun(d, body.replace(COMMENT_MARKER, '').trim());
  await ledger.saveReport({ project: project.id, prNumber: d.prNumber, channel, headSha: d.headSha, externalId, verdict: d.verdict });
  return 'posted';
}
