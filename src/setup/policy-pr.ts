// The pull request that tells Masna how to install and test a repo, opened from the Get started card.
//
// It adds the project's policy file, or only the missing commands to one that is there, on a branch of
// Masna's own. Nothing here writes to the default branch or merges: the file decides what may merge, so
// the gate always asks a person for it. The branch and its pull request on GitHub are the only state, so
// a reload, a second tab or a restart sees the same.

import { isDeepStrictEqual } from 'node:util';
import YAML from 'yaml';
import type { PolicyFileView } from '../api/types.ts';
import type { ProjectConfig } from '../config.ts';
import { filePrClientFor, type FilePrClient } from '../hosts/github-enforce.ts';
import { blobUrl, type FetchFn } from '../hosts/github.ts';
import { POLICY_BRANCH } from '../names.ts';
import { parsePolicy, type Policy } from '../policy.ts';
import { guessRepo, pipelineBlock, starterPolicy, yamlQuote } from './repo-detect.ts';

export interface Commands {
  /** Empty when nothing has to be installed. */
  install: string;
  test: string;
}

type Refusal = { status: number; error: string };

/** A sentence for the person; anything else thrown here is GitHub's or a bug. */
class Refused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MAX_COMMAND = 500;

/** The two commands as typed, trimmed, or why they cannot be used. */
export function readCommands(install: unknown, test: unknown): Commands | { error: string } {
  const c = { install: typeof install === 'string' ? install.trim() : '', test: typeof test === 'string' ? test.trim() : '' };
  if (!c.test) return { error: 'Write the command that runs the tests: without one Masna cannot check its work.' };
  for (const [name, v] of [['install', c.install], ['test', c.test]]) {
    // Control characters, and the line breaks YAML knows besides them.
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(v)) return { error: `The ${name} command has to be one line. Join several commands with &&.` };
    if (v.length > MAX_COMMAND) return { error: `The ${name} command is too long. Put it in a script in the repo and run that.` };
  }
  return c;
}

type Parsed = Record<string, unknown> & { pipeline?: Record<string, unknown> | null };

/** Whether only the two commands differ between two policies. */
function onlyCommandsDiffer(before: Parsed, after: Parsed): boolean {
  const rest = ({ pipeline, ...others }: Parsed) => {
    const { install_command: _i, test_command: _t, ...more } = pipeline ?? {};
    return [others, more];
  };
  return isDeepStrictEqual(rest(before), rest(after));
}

/**
 * The policy file with these commands in it: a whole starter when the repo has none, else the file as
 * it is, byte for byte, plus the commands. Throws when that cannot be done without rewriting the file.
 * The result is read back before it is returned, so a wrong edit never leaves this function.
 */
export function withCommands(existing: string | null, c: Commands): string {
  const fresh = existing === null || !existing.trim();
  const out = fresh ? starterPolicy(c) : edit(existing, c);
  let read: Policy['pipeline'];
  try {
    read = parsePolicy(out).pipeline;
  } catch (e) {
    throw new Error(`the file would not read back: ${(e as Error).message}`);
  }
  if ((read.installCommand ?? '') !== c.install || read.testCommand !== c.test) throw new Error('the commands would not read back the same');
  if (!fresh && !onlyCommandsDiffer(YAML.parse(existing), YAML.parse(out))) throw new Error('something else in the file would change');
  return out;
}

function edit(text: string, c: Commands): string {
  const doc = YAML.parseDocument(text);
  if (doc.errors.length) throw new Error(doc.errors[0].message);
  if (!YAML.isMap(doc.contents)) throw new Error('it is not a list of settings');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lineEnd = (at: number) => {
    const n = text.indexOf(eol, at);
    return n < 0 ? text.length : n;
  };
  const keyOf = (pair: YAML.Pair) => (YAML.isScalar(pair.key) ? pair.key.value : null);
  const pipeline = doc.contents.items.find((x) => keyOf(x) === 'pipeline');
  if (!pipeline) return `${text}${text.endsWith('\n') ? '' : eol}${eol}${pipelineBlock(c).replaceAll('\n', eol)}`;

  const wanted: [string, string][] = [['install_command', c.install], ['test_command', c.test]];
  const line = ([k, v]: [string, string]) => `${k}: ${yamlQuote(v)}`;
  const map = pipeline.value;
  if (!YAML.isMap(map) || !map.items.length) {
    // "pipeline:" with nothing under it.
    if (map && !(YAML.isScalar(map) && map.value === null)) throw new Error('its pipeline part is not a list of settings');
    const at = lineEnd((pipeline.key as YAML.Scalar).range![1]);
    return text.slice(0, at) + wanted.filter(([, v]) => v).map((w) => `${eol}  ${line(w)}`).join('') + text.slice(at);
  }

  const missing: [string, string][] = [];
  const edits: { from: number; to: number; put: string }[] = [];
  for (const w of wanted) {
    const at = map.items.find((x) => keyOf(x) === w[0]);
    if (!at) {
      if (w[1]) missing.push(w);
      continue;
    }
    const value = at.value;
    if (YAML.isScalar(value) && String(value.value ?? '') === w[1]) continue;
    if (!YAML.isScalar(value) || !value.range || value.anchor || value.tag) throw new Error(`its ${w[0]} is not plain text`);
    const [from, to] = value.range;
    edits.push({ from, to, put: `${text[from - 1] === ':' ? ' ' : ''}${yamlQuote(w[1])}` });
  }
  if (missing.length) {
    const last = map.items.at(-1)!;
    const end = ((last.value ?? last.key) as YAML.Node).range![1];
    const first = (map.items[0].key as YAML.Node).range![0];
    const indent = text.slice(text.lastIndexOf('\n', first - 1) + 1, first);
    const at = map.flow ? end : lineEnd(end);
    edits.push({ from: at, to: at, put: missing.map((w) => (map.flow ? `, ${line(w)}` : `${eol}${indent}${line(w)}`)).join('') });
  }
  let out = text;
  for (const e of edits.sort((a, b) => b.from - a.from || b.to - a.to)) out = out.slice(0, e.from) + e.put + out.slice(e.to);
  return out;
}

const TITLE = 'Tell Masna how to install and test this repo';

/** Plain words for whoever reads the pull request, with the commands where nothing in them is markup. */
export function prBody(p: Pick<ProjectConfig, 'policyPath'>, c: Commands, exists: boolean): string {
  const shown = [c.install && `Install: ${c.install}`, `Test:    ${c.test}`].filter(Boolean).join('\n');
  const fence = '`'.repeat(Math.max(3, ...[...shown.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return [
    `Masna opened this from its setup page. It ${exists ? 'adds two commands to' : 'adds'} \`${p.policyPath}\`, the file Masna reads before it works on a task here:`,
    '',
    fence,
    shown,
    fence,
    '',
    exists
      ? 'Nothing else in the file changes.'
      : 'Masna runs both commands for every task. The rest of the file is a starting point that says how risky each kind of change is: which ones always need a person, and which low-risk ones (docs, tests, texts) may merge without you once you turn auto-merging on. Edit it here if something does not fit this repo.',
    '',
    '**Please check it, then merge it yourself.** Masna never merges changes to this file on its own, and it starts using the file once it is on the default branch.',
    '',
  ].join('\n');
}

/** What went wrong with GitHub, for the person. Tokens are never part of GitHub's answers. */
function inWords(e: Error, p: ProjectConfig): Refusal {
  if (e instanceof Refused) return { status: e.status, error: e.message };
  const m = e.message;
  if (/is not installed on/.test(m)) return { status: 409, error: `Masna’s GitHub App is not installed on ${p.repo} yet. Install it from Settings, under GitHub bot.` };
  const status = Number(/^GitHub (?:App )?(\d{3})\b/.exec(m)?.[1] ?? 0);
  if (status === 401) return { status: 502, error: 'GitHub did not accept Masna’s sign-in. Check it in Settings, under GitHub bot.' };
  if (status === 403 || status === 404) return { status: 502, error: `GitHub did not let Masna do that on ${p.repo}. Check that Masna’s GitHub App (or push token) can write to its contents and pull requests.` };
  if (status) return { status: 502, error: `GitHub refused (${status}). Try again in a moment. If it keeps happening, look at the branch ${POLICY_BRANCH} on GitHub.` };
  if (e instanceof TypeError) return { status: 502, error: 'Could not reach GitHub. Check your internet connection, then try again.' };
  return { status: 502, error: `That did not work: ${m.slice(0, 200)}` };
}

interface Now {
  client: FilePrClient;
  branch: string;
  tip: string;
  file: { text: string; blob: string } | null;
  policy: Policy | null;
  /** Why the file that is there cannot be changed from here. */
  stuck: string | null;
  pr: Awaited<ReturnType<FilePrClient['prFor']>>;
}

export class PolicyPr {
  private readonly env: Record<string, string | undefined>;
  private readonly fetchFn: FetchFn;
  /** One at a time per project: a second tab's press finds the first one's pull request. */
  private readonly busy = new Map<string, Promise<unknown>>();

  constructor(o: { env?: Record<string, string | undefined>; fetch?: FetchFn } = {}) {
    this.env = o.env ?? process.env;
    this.fetchFn = o.fetch ?? fetch;
  }

  private async look(p: ProjectConfig): Promise<Now> {
    if (p.localPolicy) throw new Refused(409, `This project reads its policy from a file on this computer (${p.localPolicy}), not from the repo. Add the commands there.`);
    const client = await filePrClientFor(p, this.env, this.fetchFn);
    if (!client) throw new Refused(409, `Masna cannot open pull requests on ${p.repo} yet. Connect its GitHub App in Settings.`);
    const branch = await client.defaultBranch();
    if (branch === POLICY_BRANCH) throw new Refused(409, `The default branch of ${p.repo} is ${POLICY_BRANCH}, which Masna keeps for itself. Pick another default branch on GitHub.`);
    let tip: string;
    try {
      tip = await client.branchTip(branch);
    } catch (e) {
      if (/^GitHub 40[49]\b/.test((e as Error).message)) throw new Refused(409, `${p.repo} has no commits yet. Push a first one, then try again.`);
      throw e;
    }
    const now: Now = { client, branch, tip, file: null, policy: null, stuck: null, pr: null };
    try {
      now.file = await client.fileAt(tip, p.policyPath);
    } catch (e) {
      if (/^GitHub \d/.test((e as Error).message) || e instanceof TypeError) throw e;
      now.stuck = (e as Error).message;
    }
    if (now.file?.text.trim()) {
      try {
        now.policy = parsePolicy(now.file.text);
        withCommands(now.file.text, { install: now.policy.pipeline.installCommand ?? '', test: 'true' });
      } catch (e) {
        now.stuck = (e as Error).message;
      }
    }
    if (!now.policy?.pipeline.testCommand) now.pr = await client.prFor(POLICY_BRANCH);
    return now;
  }

  /** A refusal when GitHub did not answer: the page then keeps what it shows, and what is being typed. */
  async view(p: ProjectConfig): Promise<PolicyFileView | Refusal> {
    const v: PolicyFileView = { repo: p.repo, path: p.policyPath, state: 'blocked', exists: false, install: '', test: '', evidence: [], pr: null, fileUrl: null, error: null };
    try {
      const now = await this.look(p);
      v.exists = Boolean(now.file?.text.trim());
      if (now.policy?.pipeline.testCommand) return { ...v, state: 'ready' };
      const pr = now.pr && { number: now.pr.number, url: now.pr.url };
      if (now.pr?.state === 'open') return { ...v, state: 'waiting', pr };
      if (now.stuck) return { ...v, exists: true, ...byHand(p, now) };
      // A merged one says nothing here: the file on the default branch does.
      if (now.pr?.state === 'closed') v.pr = pr;
      const names = new Set(await now.client.rootNames(now.tip));
      const guess = await guessRepo(async (f) => {
        if (!names.has(f)) return null;
        // Only package.json is read for what is in it; for the others, being there is enough.
        return f === 'package.json' ? ((await now.client.fileAt(now.tip, f))?.text ?? null) : '';
      });
      return { ...v, state: 'form', install: now.policy?.pipeline.installCommand ?? guess?.install ?? '', test: guess?.test ?? '', evidence: guess?.evidence ?? [] };
    } catch (e) {
      const no = inWords(e as Error, p);
      return no.status >= 500 ? no : { ...v, error: no.error };
    }
  }

  /** Opens the pull request, or finds the one that is open. `pr` is null when the repo has a test command already. */
  open(p: ProjectConfig, install: unknown, test: unknown): Promise<Refusal | { pr: number | null; opened: boolean }> {
    const c = readCommands(install, test);
    if ('error' in c) return Promise.resolve({ status: 400, error: c.error });
    const run = (this.busy.get(p.id) ?? Promise.resolve()).then(() => this.openNow(p, c)).catch((e: Error) => inWords(e, p));
    this.busy.set(p.id, run);
    return run;
  }

  private async openNow(p: ProjectConfig, c: Commands): Promise<{ pr: number | null; opened: boolean }> {
    const { client, branch, tip, file, policy, stuck, pr } = await this.look(p);
    if (policy?.pipeline.testCommand) return { pr: null, opened: false };
    if (pr?.state === 'open') return { pr: pr.number, opened: false };
    let text: string;
    try {
      if (stuck) throw new Error(stuck);
      text = withCommands(file?.text ?? null, c);
    } catch (e) {
      throw new Refused(409, byHand(p, { branch, stuck: (e as Error).message }).error);
    }
    const made = await client.createBranch(POLICY_BRANCH, tip);
    // Left over from a pull request that was closed or never opened: start it again from the default branch.
    if (made.exists) await client.resetBranch(POLICY_BRANCH, tip);
    else if (!made.created) throw new Refused(502, `GitHub did not let Masna make the branch ${POLICY_BRANCH} on ${p.repo}: ${made.message.slice(0, 200)}`);
    try {
      await client.putFile({ branch: POLICY_BRANCH, path: p.policyPath, text, blob: file?.blob, message: TITLE });
      const opened = await client.openPullRequest({ head: POLICY_BRANCH, base: branch, title: TITLE, body: prBody(p, c, Boolean(file?.text.trim())) });
      return { pr: opened.number, opened: true };
    } catch (e) {
      await client.deleteBranch(POLICY_BRANCH).catch(() => {});
      throw e;
    }
  }
}

function byHand(p: ProjectConfig, now: Pick<Now, 'branch' | 'stuck'>): { fileUrl: string; error: string } {
  return {
    fileUrl: blobUrl(p.apiUrl, p.repo, now.branch, p.policyPath),
    error: `${p.repo} already has ${p.policyPath}, and Masna cannot add the commands without touching the rest of it (${(now.stuck ?? '').split('\n')[0].slice(0, 160)}). Add them on GitHub, under pipeline: install_command and test_command.`,
  };
}
