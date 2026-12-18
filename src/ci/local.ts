// Local CI: the repository's own GitHub Actions jobs, run with act (https://github.com/nektos/act) on
// this machine before the factory opens a PR, so a change that would fail CI goes back to be fixed first.
//
// What keeps it honest and safe:
//   - the workflow files come from the commit the task started from, never from the change, so an
//     agent cannot make CI easier on itself;
//   - no secrets and no GitHub token are passed; a job that needs secrets is skipped, not failed;
//   - the job containers get no Docker socket (act mounts it by default);
//   - only Linux jobs run; macOS and Windows jobs are skipped and left to GitHub.
// GitHub CI still runs everything on the PR: local CI is an early warning, not the final word.

import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { Exec } from '../agents/runner.ts';
import { firstError } from '../hosts/ci-error.ts';

/** act's medium Ubuntu image: close enough to GitHub's runner for most Node, Python and Go jobs (about 1.5 GB). */
export const DEFAULT_LOCAL_CI_IMAGE = 'catthehacker/ubuntu:act-latest';
/** Lines of a failed job's log the fix agent gets. */
const LOG_LINES = 150;

export interface LocalCiJob {
  /** The job's id in its workflow file. */
  id: string;
  /** Its name as GitHub shows it (the check name). */
  name: string;
  workflow: string;
  /** null when it was not run here. */
  ok: boolean | null;
  /** Why it was not run here. */
  skipped?: string;
  seconds?: number;
  /** The step that failed, and the first error lines. */
  step?: string;
  error?: string;
  /** The start and end of the failed job's output. */
  log?: string;
}

export interface LocalCiResult {
  jobs: LocalCiJob[];
  /** Set when nothing could run at all (no workflows, act missing). */
  note?: string;
}

interface WorkflowJob {
  id: string;
  name: string;
  workflow: string;
  runsOn: string[];
  usesSecrets: boolean;
}

const LINUX = /^(ubuntu|linux|self-hosted)/i;

/** The jobs a pull request runs, from the workflow files in `dir` (.github/workflows). */
export function pullRequestJobs(dir: string): WorkflowJob[] {
  const wfDir = path.join(dir, '.github', 'workflows');
  if (!fs.existsSync(wfDir)) return [];
  const out: WorkflowJob[] = [];
  for (const file of fs.readdirSync(wfDir).filter((f) => /\.ya?ml$/.test(f)).sort()) {
    let doc: any;
    try {
      doc = YAML.parse(fs.readFileSync(path.join(wfDir, file), 'utf8'));
    } catch {
      continue; // GitHub would not run a broken file either
    }
    const on = doc?.on ?? doc?.true; // YAML 1.1 reads a bare `on:` as true
    const triggers = typeof on === 'string' ? [on] : Array.isArray(on) ? on : on && typeof on === 'object' ? Object.keys(on) : [];
    if (!triggers.includes('pull_request')) continue;
    for (const [id, job] of Object.entries<any>(doc.jobs ?? {})) {
      if (!job || typeof job !== 'object' || job.uses) continue; // reusable workflows are left to GitHub
      const runsOn = (Array.isArray(job['runs-on']) ? job['runs-on'] : [job['runs-on']]).map((x: unknown) => String(x ?? ''));
      const text = JSON.stringify(job);
      const usesSecrets = /secrets\.(?!GITHUB_TOKEN\b)[A-Za-z_]/.test(text);
      out.push({ id, name: typeof job.name === 'string' && !job.name.includes('${{') ? job.name : id, workflow: file, runsOn, usesSecrets });
    }
  }
  return out;
}

/** Which jobs to run: the ones named in `checks` (by name or id, "check (18)" matches a matrix job "check"), or all. */
export function pickJobs(jobs: WorkflowJob[], checks: string[]): WorkflowJob[] {
  if (!checks.length) return jobs;
  const base = (n: string) => n.replace(/\s*\(.*\)$/, '').trim().toLowerCase();
  const wanted = new Set(checks.map(base));
  return jobs.filter((j) => wanted.has(j.name.toLowerCase()) || wanted.has(j.id.toLowerCase()));
}

/** Why a job cannot run here, or null. */
export function skipReason(j: WorkflowJob): string | null {
  const label = j.runsOn.find((r) => r) ?? '';
  if (label.includes('${{')) return `its runner is chosen at run time (${label})`;
  if (!j.runsOn.some((r) => LINUX.test(r))) return `it runs on ${label || 'an unknown runner'}, and only Linux jobs run locally`;
  if (j.usesSecrets) return 'it needs secrets, which are never passed to local runs';
  return null;
}

interface ActLine {
  job?: string;
  jobID?: string;
  step?: string;
  stepResult?: string;
  jobResult?: string;
  msg?: string;
}

/** What act's --json output says about one job: whether it passed, the failed step, and its output. */
export function parseActOutput(stdout: string): { ok: boolean | null; step?: string; output: string } {
  let ok: boolean | null = null;
  let step: string | undefined;
  const lines: string[] = [];
  for (const raw of stdout.split('\n')) {
    if (!raw.trim()) continue;
    let l: ActLine;
    try {
      l = JSON.parse(raw);
    } catch {
      lines.push(raw);
      continue;
    }
    if (typeof l.msg === 'string' && l.msg.trim()) lines.push(l.msg.replace(/\s+$/, ''));
    if (l.stepResult === 'failure' && !step && l.step) step = l.step.replace(/^Main /, '').replace(/^Run /, '');
    if (l.jobResult === 'failure') ok = false;
    else if (l.jobResult === 'success' && ok === null) ok = true;
  }
  return { ok, step, output: lines.join('\n') };
}

/** The start and the end of a long output, at most `max` lines. */
function headTail(text: string, max: number): string {
  const all = text.split('\n').filter((l) => l.trim());
  if (all.length <= max) return all.join('\n');
  const head = Math.floor(max / 3);
  return [...all.slice(0, head), `… ${all.length - max} lines left out …`, ...all.slice(-(max - head))].join('\n');
}

export interface LocalCiOptions {
  /** The change's working copy. */
  repo: string;
  /** The commit whose workflow files count (where the task started). */
  base: string;
  /** An empty folder to copy the change into. */
  workdir: string;
  /** Check names to run (the project's ci_checks); empty runs every pull_request job. */
  checks: string[];
  image: string;
  timeoutMs: number;
}

export class LocalCi {
  private exec: Exec;
  constructor(exec: Exec) {
    this.exec = exec;
  }

  /** Whether act is installed. */
  async available(): Promise<boolean> {
    const r = await this.exec('act', ['--version'], { timeoutMs: 15_000 }).catch(() => null);
    return Boolean(r && r.code === 0);
  }

  async run(o: LocalCiOptions): Promise<LocalCiResult> {
    // A copy of the change, with the workflow files as they were where the task started.
    fs.rmSync(o.workdir, { recursive: true, force: true });
    fs.cpSync(o.repo, o.workdir, { recursive: true, verbatimSymlinks: true, filter: (src) => path.basename(src) !== 'node_modules' || path.dirname(src) !== o.repo });
    const wf = path.join(o.workdir, '.github', 'workflows');
    fs.rmSync(wf, { recursive: true, force: true });
    const ls = await this.exec('git', ['-C', o.repo, 'ls-tree', '-r', '--name-only', o.base, '--', '.github/workflows'], { timeoutMs: 30_000 });
    if (ls.code !== 0) throw new Error(`could not read the workflow files at ${o.base.slice(0, 7)}: ${ls.stderr.trim().slice(0, 200)}`);
    for (const f of ls.stdout.split('\n').filter(Boolean)) {
      const show = await this.exec('git', ['-C', o.repo, 'show', `${o.base}:${f}`], { timeoutMs: 30_000 });
      if (show.code !== 0) continue;
      fs.mkdirSync(path.dirname(path.join(o.workdir, f)), { recursive: true });
      fs.writeFileSync(path.join(o.workdir, f), show.stdout);
    }
    const all = pullRequestJobs(o.workdir);
    if (!all.length) return { jobs: [], note: 'the repository has no workflow that runs on pull requests' };
    const picked = pickJobs(all, o.checks);
    if (!picked.length) return { jobs: [], note: `no pull request job matches the project's CI checks (${o.checks.join(', ')})` };
    const jobs: LocalCiJob[] = [];
    const deadline = Date.now() + o.timeoutMs;
    for (const j of picked) {
      const base = { id: j.id, name: j.name, workflow: j.workflow };
      const why = skipReason(j);
      if (why) {
        jobs.push({ ...base, ok: null, skipped: why });
        continue;
      }
      const left = deadline - Date.now();
      if (left < 30_000) {
        jobs.push({ ...base, ok: null, skipped: 'the local CI time limit ran out' });
        continue;
      }
      const started = Date.now();
      const platforms = [...new Set(j.runsOn.filter((r) => LINUX.test(r)))].flatMap((r) => ['-P', `${r}=${o.image}`]);
      const r = await this.exec(
        'act',
        ['pull_request', '-W', `.github/workflows/${j.workflow}`, '-j', j.id, '--json', '--rm', '--pull=false', '--container-daemon-socket', '-', ...platforms],
        { cwd: o.workdir, timeoutMs: left },
      );
      const parsed = parseActOutput(r.stdout);
      const seconds = Math.round((Date.now() - started) / 1000);
      if (r.timedOut) {
        jobs.push({ ...base, ok: false, seconds, error: `timed out after ${seconds}s`, log: headTail(parsed.output, LOG_LINES) });
        continue;
      }
      const ok = parsed.ok ?? r.code === 0;
      const output = parsed.output || `${r.stdout}\n${r.stderr}`;
      jobs.push({
        ...base, ok, seconds,
        ...(ok ? {} : {
          ...(parsed.step ? { step: parsed.step } : {}),
          error: firstError(output) ?? (r.stderr.trim().split('\n').at(-1) || `act exited with code ${r.code}`).slice(0, 220),
          log: headTail(output, LOG_LINES),
        }),
      });
    }
    return { jobs };
  }

  /** Pulls the runner image unless it is already here (the first time takes a while). */
  async ensureImage(image: string, timeoutMs: number): Promise<void> {
    const have = await this.exec('docker', ['image', 'inspect', image], { timeoutMs: 30_000 });
    if (have.code === 0) return;
    const pull = await this.exec('docker', ['pull', image], { timeoutMs });
    if (pull.code !== 0) throw new Error(`could not pull ${image}: ${(pull.stderr || pull.stdout).trim().split('\n').at(-1)}`);
  }
}

/** The PR's line about local CI. */
export function localCiSummary(r: LocalCiResult): string {
  if (r.note) return `Local CI: not run (${r.note}).`;
  const part = (j: LocalCiJob) => `\`${j.name}\` ${j.ok === null ? `skipped (${j.skipped})` : j.ok ? `passed in ${j.seconds}s` : `failed${j.step ? ` at "${j.step}"` : ''}`}`;
  return `Local CI (act): ${r.jobs.map(part).join(', ')}.`;
}
