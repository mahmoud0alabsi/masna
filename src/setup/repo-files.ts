// The two files that steer a repo, read and changed from the dashboard: the policy and MASNA.md.
//
// Saving never writes to the default branch. It commits to a branch of Masna's own and opens a pull
// request, which only a person merges (both files are tripwires). While that pull request is open,
// editing starts from its version and a new save adds to it, so there is one per file.

import YAML from 'yaml';
import type { RepoFileCheck, RepoFileId, RepoFileView } from '../api/types.ts';
import type { ProjectConfig } from '../config.ts';
import { filePrClientFor, type FilePrClient } from '../hosts/github-enforce.ts';
import { blobUrl, type FetchFn } from '../hosts/github.ts';
import { POLICY_EDIT_BRANCH, RULES_EDIT_BRANCH, RULES_FILE } from '../names.ts';
import { BUILTIN_TRIPWIRES, parsePolicy } from '../policy.ts';
import { MAX_RULES } from '../rules.ts';
import { applyOp, readOp } from './policy-form.ts';
import { starterPolicy } from './repo-detect.ts';

type Refusal = { status: number; error: string };

class Refused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Far more than either file should ever be, and well inside what a request may carry. */
const MAX_FILE = 60_000;

/** The headings a first MASNA.md usually has (rules.ts, DRAFT_TASK). */
const RULES_STARTER = `## Project\n\n## Architecture\n\n## Tests\n\n## Never\n\n## Review\n`;

export const isRepoFile = (v: unknown): v is RepoFileId => v === 'policy' || v === 'rules';

const spec = (p: ProjectConfig, file: RepoFileId) =>
  file === 'policy'
    ? { path: p.policyPath, branch: POLICY_EDIT_BRANCH, title: 'Change what Masna needs you to review' }
    : { path: RULES_FILE, branch: RULES_EDIT_BRANCH, title: `Change the rules agents follow (${RULES_FILE})` };

/** Why a text cannot be saved, with the line when it is known; null when it can. */
export function problemWith(file: RepoFileId, text: string): { error: string; line: number | null } | null {
  if (!text.trim()) return { error: 'The file is empty.', line: null };
  if (text.length > MAX_FILE) return { error: 'The file is too long to save from here.', line: null };
  if (file !== 'policy') return null;
  try {
    parsePolicy(text);
    return null;
  } catch (e) {
    const message = (e as Error).message.split('\n')[0].replace(/:$/, '');
    return { error: message.slice(0, 300), line: lineOf(text, message) };
  }
}

function lineOf(text: string, message: string): number | null {
  const at = /at line (\d+)/.exec(message);
  if (at) return Number(at[1]);
  // parsePolicy names the rule or tripwire: point at it.
  const named = /^(rule|tripwire|content tripwire) "([^"]+)"/.exec(message);
  if (!named) return null;
  const doc = YAML.parseDocument(text);
  const seq: any = doc.get(named[1] === 'rule' ? 'rules' : named[1] === 'tripwire' ? 'tripwires' : 'content_tripwires', true);
  if (!YAML.isSeq(seq)) return null;
  const item: any = seq.items.find((x: any) => String(x?.get?.('name')) === named[2]);
  if (!item?.range) return null;
  const wrong = /tier must be/.test(message) ? item.get('tier', true) : null;
  return text.slice(0, (wrong?.range ?? item.range)[0]).split('\n').length;
}

/** What the dashboard shows for a text being edited, after one form change when there is one. */
export function checkFile(file: RepoFileId, text: string, op?: unknown): RepoFileCheck | Refusal {
  let next = text;
  if (op !== undefined && op !== null) {
    if (file !== 'policy') return { status: 400, error: 'Only the policy has a form.' };
    const read = readOp(op);
    if ('error' in read) return { status: 400, error: read.error };
    try {
      next = applyOp(text, read);
    } catch (e) {
      return { status: 409, error: `The form cannot make that change (${(e as Error).message.split('\n')[0].slice(0, 160)}). Make it under File.` };
    }
  }
  const problem = problemWith(file, next);
  return { text: next, error: problem?.error ?? null, line: problem?.line ?? null, policy: file === 'policy' && !problem ? parsePolicy(next) : null };
}

interface Now {
  client: FilePrClient | null;
  base: string;
  /** The file on the default branch. */
  main: { text: string; blob: string } | null;
  /** The file on Masna's branch, while its pull request is open. */
  pending: { text: string; blob: string } | null;
  pr: { number: number; url: string } | null;
}

export class RepoFiles {
  private readonly env: Record<string, string | undefined>;
  private readonly fetchFn: FetchFn;
  /** One save at a time per project and file. */
  private readonly busy = new Map<string, Promise<unknown>>();

  constructor(o: { env?: Record<string, string | undefined>; fetch?: FetchFn } = {}) {
    this.env = o.env ?? process.env;
    this.fetchFn = o.fetch ?? fetch;
  }

  private async look(p: ProjectConfig, file: RepoFileId): Promise<Now> {
    const { path, branch } = spec(p, file);
    const client = await filePrClientFor(p, this.env, this.fetchFn);
    if (!client) throw new Refused(409, `Masna cannot open pull requests on ${p.repo} yet. Connect its GitHub App in Settings.`);
    const base = await client.defaultBranch();
    if (base === branch) throw new Refused(409, `The default branch of ${p.repo} is ${branch}, which Masna keeps for itself.`);
    const [main, open] = await Promise.all([client.fileAt(base, path), client.prFor(branch)]);
    const pr = open?.state === 'open' ? { number: open.number, url: open.url } : null;
    const pending = pr ? await client.fileAt(branch, path) : null;
    return { client, base, main, pending, pr };
  }

  async view(p: ProjectConfig, file: RepoFileId): Promise<RepoFileView | Refusal> {
    const { path } = spec(p, file);
    const v: RepoFileView = {
      file, repo: p.repo, path, branch: null, state: 'blocked', text: null, pending: null, blob: null, pr: null, url: null, policy: null, pendingPolicy: null,
      starter: file === 'policy' ? starterPolicy({ install: '', test: '' }) : RULES_STARTER, problem: null, builtin: file === 'policy' ? BUILTIN_TRIPWIRES : [], maxLength: file === 'rules' ? MAX_RULES : null, error: null,
    };
    if (file === 'policy' && p.localPolicy) return { ...v, error: `This project reads its policy from a file on this computer (${p.localPolicy}), not from the repo. Change it there.` };
    try {
      const now = await this.look(p, file);
      const text = now.main?.text ?? null;
      const shown = text === null ? null : checkFile(file, text);
      const later = now.pending ? checkFile(file, now.pending.text) : null;
      return {
        ...v,
        branch: now.base,
        state: now.main ? 'present' : 'missing',
        text,
        pending: now.pending?.text ?? null,
        // What a save replaces: the open pull request's version when there is one.
        blob: (now.pr ? now.pending : now.main)?.blob ?? null,
        pr: now.pr,
        url: now.main ? blobUrl(p.apiUrl, p.repo, now.base, path) : null,
        policy: shown && 'policy' in shown ? shown.policy : null,
        pendingPolicy: later && 'policy' in later ? later.policy : null,
        problem: shown && 'error' in shown ? shown.error : null,
      };
    } catch (e) {
      const no = inWords(e as Error, p);
      return no.status >= 500 ? no : { ...v, error: no.error };
    }
  }

  /** Opens the pull request with this text, or adds to the open one. `blob`: what the editor started from. */
  save(p: ProjectConfig, file: RepoFileId, text: unknown, blob: unknown, title: unknown): Promise<Refusal | { pr: number; url: string; opened: boolean }> {
    if (typeof text !== 'string') return Promise.resolve({ status: 400, error: 'There is nothing to save.' });
    if (file === 'policy' && p.localPolicy) return Promise.resolve({ status: 409, error: 'This project reads its policy from a file on this computer.' });
    const problem = problemWith(file, text);
    if (problem) return Promise.resolve({ status: 400, error: `Not saved: ${problem.error}` });
    const name = (typeof title === 'string' ? title : '').replace(/\s+/g, ' ').trim().slice(0, 200) || spec(p, file).title;
    const key = `${p.id}:${file}`;
    const run = (this.busy.get(key) ?? Promise.resolve())
      .then(() => this.saveNow(p, file, text, typeof blob === 'string' ? blob : null, name))
      .catch((e: Error) => inWords(e, p));
    this.busy.set(key, run);
    return run;
  }

  private async saveNow(p: ProjectConfig, file: RepoFileId, text: string, blob: string | null, title: string) {
    const { path, branch } = spec(p, file);
    const { client: c, base, main, pending, pr } = await this.look(p, file);
    const client = c!;
    const from = pr ? pending : main;
    if ((from?.blob ?? null) !== blob) throw new Refused(409, `${path} changed on GitHub since you started editing. Copy what you wrote, press Discard, then edit again.`);
    if (from && from.text === text) throw new Refused(409, 'Nothing changed.');
    const body = prBody(path);
    if (pr) {
      await client.putFile({ branch, path, text, blob: from?.blob, message: title });
      return { pr: pr.number, url: pr.url, opened: false };
    }
    const tip = await client.branchTip(base);
    const made = await client.createBranch(branch, tip);
    // Left over from a pull request that was merged or closed: start it again from the default branch.
    if (made.exists) await client.resetBranch(branch, tip);
    else if (!made.created) throw new Refused(502, `GitHub did not let Masna make the branch ${branch} on ${p.repo}: ${made.message.slice(0, 200)}`);
    try {
      await client.putFile({ branch, path, text, blob: main?.blob, message: title });
      const opened = await client.openPullRequest({ head: branch, base, title, body });
      return { pr: opened.number, url: opened.url, opened: true };
    } catch (e) {
      await client.deleteBranch(branch).catch(() => {});
      throw e;
    }
  }
}

export function prBody(path: string): string {
  return [
    `Written in Masna's Rules page. It changes \`${path}\`.`,
    '',
    '**Please check it, then merge it yourself.** Masna never merges changes to this file on its own, and the new version applies once it is on the default branch.',
    '',
  ].join('\n');
}

function inWords(e: Error, p: ProjectConfig): Refusal {
  if (e instanceof Refused) return { status: e.status, error: e.message };
  const m = e.message;
  if (/is not installed on/.test(m)) return { status: 409, error: `Masna’s GitHub App is not installed on ${p.repo} yet. Install it from Settings, under GitHub bot.` };
  const status = Number(/^GitHub (?:App )?(\d{3})\b/.exec(m)?.[1] ?? 0);
  if (status === 401) return { status: 502, error: 'GitHub did not accept Masna’s sign-in. Check it in Settings, under GitHub bot.' };
  if (status === 403 || status === 404) return { status: 502, error: `GitHub did not let Masna do that on ${p.repo}. Check that Masna’s GitHub App (or push token) can write to its contents and pull requests.` };
  if (status === 409) return { status: 409, error: 'The file changed on GitHub while saving. Reload the page and try again.' };
  if (status) return { status: 502, error: `GitHub refused (${status}). Try again in a moment.` };
  if (e instanceof TypeError) return { status: 502, error: 'Could not reach GitHub. Check your internet connection, then try again.' };
  return { status: 502, error: `That did not work: ${m.slice(0, 200)}` };
}
