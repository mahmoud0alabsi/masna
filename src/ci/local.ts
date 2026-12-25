// Local CI: the repository's own GitHub Actions jobs, run with act (https://github.com/nektos/act) on
// this machine before the factory opens a PR, so a change that would fail CI goes back to be fixed first.
//
// What keeps it honest and safe:
//   - the workflow files come from the commit the task started from, never from the change, so an
//     agent cannot make CI easier on itself;
//   - no secrets and no GitHub token are passed; a job that needs secrets is skipped, not failed;
//   - act itself runs in a container the factory builds from act's official release (pinned version,
//     checked against its published checksum), so nothing is installed on this machine. That one
//     container gets the Docker socket, because act starts the job containers; the job containers,
//     where the repository's code runs, get no Docker socket (act mounts it by default);
//   - only Linux jobs run; macOS and Windows jobs are skipped and left to GitHub.
// GitHub CI still runs everything on the PR: local CI is an early warning, not the final word.

import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { Exec } from '../agents/runner.ts';
import { whileRunning } from '../agents/running.ts';
import { firstError } from '../hosts/ci-error.ts';

/** act's medium Ubuntu image: close enough to GitHub's runner for most Node, Python and Go jobs (about 1.5 GB). */
export const DEFAULT_LOCAL_CI_IMAGE = 'catthehacker/ubuntu:act-latest';
/** act's official release, built into a small image on first use. */
export const ACT_VERSION = '0.2.99';
const ACT_SHA256: Record<string, string> = {
  arm64: 'e7544abd0d74a06fd63a158a45c0f935c54a3f8759bf4c615034b1eb66d3a950',
  x86_64: '244abf6b011257ae959be907d618a8243863991020190c9107e151b545e32cdd',
};
export const ACT_IMAGE = `masna/act:${ACT_VERSION}`;
/** A named volume for act's cache of downloaded actions, so actions/checkout is not fetched every run. */
const ACT_CACHE_VOLUME = 'masna-act-cache';

/** The Dockerfile of the act image: Alpine, CA certificates, and act's release binary after its checksum matches. */
export function actDockerfile(): string {
  return [
    'FROM alpine:3.21',
    'ARG TARGETARCH',
    'RUN apk add --no-cache ca-certificates curl \\',
    ' && case "${TARGETARCH:-$(uname -m)}" in arm64|aarch64) A=arm64; S=' + ACT_SHA256.arm64 + ' ;; *) A=x86_64; S=' + ACT_SHA256.x86_64 + ' ;; esac \\',
    ` && curl -fsSL -o /tmp/act.tgz "https://github.com/nektos/act/releases/download/v${ACT_VERSION}/act_Linux_$A.tar.gz" \\`,
    ' && echo "$S  /tmp/act.tgz" | sha256sum -c - \\',
    ' && tar -xzf /tmp/act.tgz -C /usr/local/bin act && rm /tmp/act.tgz && apk del curl',
    // act asks which runner image to use on its first run unless it has a config file.
    'RUN touch /root/.actrc',
    'WORKDIR /work',
    'ENTRYPOINT ["act"]',
    '',
  ].join('\n');
}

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
  /** The act image (default ACT_IMAGE). */
  actImage?: string;
}

export class LocalCi {
  private exec: Exec;
  constructor(exec: Exec) {
    this.exec = exec;
  }

  /** Whether Docker is running (act runs in a container, so nothing else is needed). */
  async available(): Promise<boolean> {
    const r = await this.exec('docker', ['version', '--format', '{{.Server.Version}}'], { timeoutMs: 15_000 }).catch(() => null);
    return Boolean(r && r.code === 0);
  }

  async run(o: LocalCiOptions): Promise<LocalCiResult> {
    // A copy of the change, with the workflow files as they were where the task started.
    fs.rmSync(o.workdir, { recursive: true, force: true });
    // On Windows no node_modules at any depth: Windows cannot read the links a container makes in them.
    const skip = (src: string) => path.basename(src) === 'node_modules' && (process.platform === 'win32' || path.dirname(src) === o.repo);
    fs.cpSync(o.repo, o.workdir, { recursive: true, verbatimSymlinks: true, filter: (src) => !skip(src) });
    const wf = path.join(o.workdir, '.github', 'workflows');
    fs.rmSync(wf, { recursive: true, force: true });
    // The factory clones with --separate-git-dir (<repo>.git) and the working copy has no .git, so
    // `git -C repo` would walk up to whatever repository holds the workspace. Point at the git dir.
    const sep = `${o.repo.replace(/[\\/]+$/, '')}.git`;
    const where = fs.existsSync(sep) ? ['--git-dir', sep] : ['-C', o.repo];
    const ls = await this.exec('git', [...where, 'ls-tree', '-r', '--name-only', o.base, '--', '.github/workflows'], { timeoutMs: 30_000 });
    if (ls.code !== 0) throw new Error(`could not read the workflow files at ${o.base.slice(0, 7)}: ${ls.stderr.trim().slice(0, 200)}`);
    for (const f of ls.stdout.split('\n').filter(Boolean)) {
      const show = await this.exec('git', [...where, 'show', `${o.base}:${f}`], { timeoutMs: 30_000 });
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
      const name = `sf-act-${process.pid}-${Date.now().toString(36)}`;
      const r = await whileRunning(name, () => this.exec(
        'docker',
        [
          'run', '--rm', '--name', name,
          // act starts the job containers through Docker; the jobs themselves never get this socket.
          '-v', '/var/run/docker.sock:/var/run/docker.sock',
          '-v', `${o.workdir}:/work`,
          '-v', `${ACT_CACHE_VOLUME}:/root/.cache/act`,
          o.actImage ?? ACT_IMAGE,
          'pull_request', '-W', `.github/workflows/${j.workflow}`, '-j', j.id, '--json', '--rm', '--pull=false', '--container-daemon-socket', '-', ...platforms,
        ],
        { timeoutMs: left },
      ));
      if (r.timedOut) await this.exec('docker', ['rm', '-f', name], { timeoutMs: 30_000 }).catch(() => undefined);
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

  /** Builds the act image and pulls the runner image, unless they are already here (the first time takes a while). */
  async ensureImage(image: string, timeoutMs: number): Promise<void> {
    const has = async (i: string) => (await this.exec('docker', ['image', 'inspect', i], { timeoutMs: 30_000 })).code === 0;
    const last = (r: { stdout: string; stderr: string }) => (r.stderr || r.stdout).trim().split('\n').at(-1);
    if (!(await has(ACT_IMAGE))) {
      const b = await this.exec('docker', ['build', '-t', ACT_IMAGE, '-'], { input: actDockerfile(), timeoutMs });
      if (b.code !== 0) throw new Error(`could not build the act image: ${last(b)}`);
    }
    if (!(await has(image))) {
      const pull = await this.exec('docker', ['pull', image], { timeoutMs });
      if (pull.code !== 0) throw new Error(`could not pull ${image}: ${last(pull)}`);
    }
  }
}

/** The PR's line about local CI. */
export function localCiSummary(r: LocalCiResult): string {
  if (r.note) return `Local CI: not run (${r.note}).`;
  const part = (j: LocalCiJob) => `\`${j.name}\` ${j.ok === null ? `skipped (${j.skipped})` : j.ok ? `passed in ${j.seconds}s` : `failed${j.step ? ` at "${j.step}"` : ''}`}`;
  return `Local CI (act): ${r.jobs.map(part).join(', ')}.`;
}
