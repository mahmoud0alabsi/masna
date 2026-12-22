// Coding agents run only inside a Docker container that sees one task's working
// copy and the one credential the project names. Nothing here uses a shell
// string: every process gets an argument list, and secrets travel in the child
// environment, never on a command line.

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import type { AgentRole, Usage } from '../tasks/types.ts';

export interface ExecOpts {
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  input?: string;
  /** Called with each chunk of stdout and stderr as it arrives (for progress); the result still has all of it. */
  onOutput?: (chunk: string) => void;
}
export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}
export type Exec = (cmd: string, args: string[], opts?: ExecOpts) => Promise<ExecResult>;

const MAX_OUTPUT = 8 * 1024 * 1024;

/** Runs a process; env is added to a minimal base environment (PATH, HOME), not the whole parent env. */
export const realExec: Exec = (cmd, args, opts = {}) =>
  new Promise((resolve) => {
    const base: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? os.tmpdir() };
    for (const k of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'LANG']) if (process.env[k]) base[k] = process.env[k]!;
    const child = spawn(cmd, args, { cwd: opts.cwd, env: { ...base, ...(opts.env ?? {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill('SIGKILL');
        }, opts.timeoutMs)
      : null;
    child.stdout.on('data', (d) => {
      if (stdout.length < MAX_OUTPUT) stdout += d;
      opts.onOutput?.(String(d));
    });
    child.stderr.on('data', (d) => {
      if (stderr.length < MAX_OUTPUT) stderr += d;
      opts.onOutput?.(String(d));
    });
    child.on('error', (e) => {
      if (timer) clearTimeout(timer);
      resolve({ code: 127, stdout, stderr: stderr + String(e.message), timedOut });
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? 137, stdout, stderr, timedOut });
    });
    // A process may exit without reading its input; that EPIPE is not an error of ours (its exit code says what happened).
    child.stdin.on('error', () => {});
    child.stdin.end(opts.input ?? '');
  });

export interface SandboxRun {
  workdir: string;
  command: string[];
  /** Variables to pass into the container: names go on the command line, values only in the child env. */
  env: Record<string, string>;
  timeoutMs: number;
  network: boolean;
  input?: string;
  /** Another image for this run only (default: the sandbox's image). */
  image?: string;
  mounts?: { host: string; container: string; readOnly: boolean }[];
  /** Mounts the working copy read-only, so nothing in the container can change it. */
  readOnlyWorkdir?: boolean;
}

/** What each agent container may use; the factory's workers settings set it (live). */
export const containerLimits = { cpus: 2, memoryGb: 4 };

export class Sandbox {
  private exec: Exec;
  readonly image: string;

  constructor(exec: Exec, image: string) {
    this.exec = exec;
    this.image = image;
  }

  async available(): Promise<boolean> {
    const r = await this.exec('docker', ['info', '--format', '{{.ServerVersion}}'], { timeoutMs: 15_000 });
    return r.code === 0;
  }

  async imagePresent(): Promise<boolean> {
    return (await this.exec('docker', ['image', 'inspect', this.image], { timeoutMs: 15_000 })).code === 0;
  }

  async run(o: SandboxRun): Promise<ExecResult> {
    const name = `sf-${crypto.randomBytes(6).toString('hex')}`;
    const uid = typeof process.getuid === 'function' ? `${process.getuid()}:${process.getgid!()}` : '1000:1000';
    const args = [
      'run', '--rm', '-i', '--name', name,
      '--network', o.network ? 'bridge' : 'none',
      '--memory', `${Math.round(containerLimits.memoryGb * 1024)}m`, '--cpus', String(containerLimits.cpus), '--pids-limit', '1024',
      '--user', uid, '-e', 'HOME=/tmp/home',
      '-v', `${o.workdir}:/work${o.readOnlyWorkdir ? ':ro' : ''}`, '-w', '/work',
    ];
    for (const m of o.mounts ?? []) args.push('-v', `${m.host}:${m.container}${m.readOnly ? ':ro' : ''}`);
    for (const k of Object.keys(o.env)) args.push('-e', k);
    args.push(o.image ?? this.image, ...o.command);
    const r = await this.exec('docker', args, { env: o.env, timeoutMs: o.timeoutMs, input: o.input });
    if (r.timedOut) await this.exec('docker', ['kill', name], { timeoutMs: 15_000 });
    return r;
  }
}

export interface AgentResult {
  ok: boolean;
  exitCode: number;
  output: string;
  usage: Usage | null;
  timedOut: boolean;
  /** Raw stdout/stderr, for the transcript file. */
  raw: string;
}

/** Where an agent container finds the pictures of RunOptions.images. */
export const IMAGES_DIR = '/masna/screens';
const imageMounts = (o: RunOptions) => (o.images ? { mounts: [{ host: o.images.dir, container: IMAGES_DIR, readOnly: true }] } : {});

export interface RunOptions {
  role: AgentRole;
  prompt: string;
  workdir: string;
  timeoutMs: number;
  readOnly: boolean;
  /** The model to run on; null or absent leaves the agent on its own default. */
  model?: string | null;
  /** Pictures the agent may look at: a host folder, mounted read-only at IMAGES_DIR, and the files in it. */
  images?: { dir: string; files: string[] };
}

/** The model that did most of a Claude Code run (by cost, then tokens), from its `modelUsage`. */
export function mainModel(modelUsage: unknown): string | undefined {
  if (!modelUsage || typeof modelUsage !== 'object') return undefined;
  const score = (u: any) => [Number(u?.costUSD) || 0, (Number(u?.inputTokens) || 0) + (Number(u?.outputTokens) || 0)];
  let best: [string, number[]] | undefined;
  for (const [m, u] of Object.entries(modelUsage)) {
    const sc = score(u);
    if (!best || sc[0] > best[1][0] || (sc[0] === best[1][0] && sc[1] > best[1][1])) best = [m, sc];
  }
  return best?.[0];
}

export interface AgentRunner {
  readonly name: string;
  run(o: RunOptions): Promise<AgentResult>;
}

function credential(name: string, source: NodeJS.ProcessEnv | Record<string, string | undefined>): Record<string, string> {
  const v = source[name];
  return v ? { [name]: v } : {};
}

/** Claude Code headless (`claude -p`), prompt on stdin, JSON result on stdout. */
export class ClaudeCodeRunner implements AgentRunner {
  readonly name = 'claude-code';
  private sb: Sandbox;
  private credentialEnv: string;
  private source: NodeJS.ProcessEnv | Record<string, string | undefined>;

  constructor(sb: Sandbox, credentialEnv: string, source: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env) {
    this.sb = sb;
    this.credentialEnv = credentialEnv;
    this.source = source;
  }

  async run(o: RunOptions): Promise<AgentResult> {
    const command = ['claude', '-p', '--output-format', 'json'];
    if (o.model) command.push('--model', o.model);
    if (o.images) command.push('--add-dir', IMAGES_DIR);
    if (o.readOnly) command.push('--permission-mode', 'dontAsk', '--allowedTools', 'Read,Grep,Glob');
    else command.push('--permission-mode', 'bypassPermissions');
    const r = await this.sb.run({ workdir: o.workdir, command, env: credential(this.credentialEnv, this.source), timeoutMs: o.timeoutMs, network: true, input: o.prompt, ...imageMounts(o) });
    const raw = `${r.stdout}\n--- stderr ---\n${r.stderr}`;
    let parsed: any = null;
    try {
      parsed = JSON.parse(r.stdout.trim().split('\n').pop() ?? '');
    } catch {
      /* not JSON: treated as failure below */
    }
    const usage: Usage | null = parsed
      ? {
          ...(typeof parsed.total_cost_usd === 'number' ? { costUsd: parsed.total_cost_usd } : {}),
          ...(parsed.usage?.input_tokens !== undefined ? { inputTokens: parsed.usage.input_tokens } : {}),
          ...(parsed.usage?.output_tokens !== undefined ? { outputTokens: parsed.usage.output_tokens } : {}),
          ...((mainModel(parsed.modelUsage) ?? o.model) ? { model: mainModel(parsed.modelUsage) ?? o.model! } : {}),
        }
      : null;
    const ok = r.code === 0 && !r.timedOut && parsed !== null && !parsed.is_error;
    const output = parsed?.result ?? (r.stderr.trim() || r.stdout.trim()).slice(0, 2000);
    return { ok, exitCode: r.code, output: String(output), usage, timedOut: r.timedOut, raw };
  }
}

/** Codex headless (`codex exec --json`), prompt on stdin, JSON lines on stdout. */
export class CodexRunner implements AgentRunner {
  readonly name = 'codex';
  private sb: Sandbox;
  private credentialEnv: string;
  private source: NodeJS.ProcessEnv | Record<string, string | undefined>;

  constructor(sb: Sandbox, credentialEnv: string, source: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env) {
    this.sb = sb;
    this.credentialEnv = credentialEnv;
    this.source = source;
  }

  async run(o: RunOptions): Promise<AgentResult> {
    // The container is the sandbox; Codex's own sandbox does not work inside Docker.
    const command = ['codex', 'exec', '--json', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', ...(o.model ? ['--model', o.model] : []), ...(o.images?.files ?? []).map((f) => `--image=${IMAGES_DIR}/${f}`), '-'];
    const r = await this.sb.run({ workdir: o.workdir, command, env: credential(this.credentialEnv, this.source), timeoutMs: o.timeoutMs, network: true, input: o.prompt, ...imageMounts(o) });
    let output = '';
    let usage: Usage | null = null;
    let error = '';
    for (const line of r.stdout.split('\n')) {
      let ev: any;
      try {
        ev = JSON.parse(line);
      } catch {
        continue;
      }
      if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') output = String(ev.item.text ?? '');
      if (ev.type === 'turn.completed' && ev.usage) usage = { inputTokens: ev.usage.input_tokens, outputTokens: ev.usage.output_tokens, ...(o.model ? { model: o.model } : {}) };
      if (ev.type === 'error' || ev.type === 'turn.failed') error = String(ev.message ?? ev.error?.message ?? 'Codex failed');
    }
    const ok = r.code === 0 && !r.timedOut && !error && output !== '';
    return { ok, exitCode: r.code, output: output || error || r.stderr.slice(0, 2000), usage, timedOut: r.timedOut, raw: `${r.stdout}\n--- stderr ---\n${r.stderr}` };
  }
}

/** Free models on OpenCode's own service, where a reported cost of 0 is the real price. */
const FREE_OPENCODE_MODEL = /^opencode\/(.+-free|big-pickle)$/;

/**
 * What a read-only OpenCode run may do. On its own OpenCode runs commands and edits files without
 * asking, so everything but reading is denied (and the working copy is mounted read-only too).
 */
function openCodeReadOnly(images: boolean): string {
  return JSON.stringify({ permission: { '*': 'deny', read: 'allow', grep: 'allow', glob: 'allow', ...(images ? { external_directory: { [`${IMAGES_DIR}/*`]: 'allow' } } : {}) } });
}

/** OpenCode headless (`opencode run --format json`), prompt on stdin, JSON lines on stdout. */
export class OpenCodeRunner implements AgentRunner {
  readonly name = 'opencode';
  private sb: Sandbox;
  private credentialEnv: string;
  private source: NodeJS.ProcessEnv | Record<string, string | undefined>;

  constructor(sb: Sandbox, credentialEnv: string, source: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env) {
    this.sb = sb;
    this.credentialEnv = credentialEnv;
    this.source = source;
  }

  async run(o: RunOptions): Promise<AgentResult> {
    // With no --model OpenCode picks one itself, possibly a free model that trains on what it reads.
    if (!o.model) {
      const why = 'OpenCode needs you to choose a model for this step (dashboard Workflow page, or masna project set <id> --model default=<provider/model>).';
      return { ok: false, exitCode: 1, output: why, usage: null, timedOut: false, raw: why };
    }
    const command = ['opencode', 'run', '--standalone', '--format', 'json', '--model', o.model, ...(o.images?.files ?? []).map((f) => `--file=${IMAGES_DIR}/${f}`)];
    if (!o.readOnly) command.push('--auto');
    const env = {
      ...credential(this.credentialEnv, this.source),
      // The image pins the version.
      OPENCODE_DISABLE_AUTOUPDATE: '1',
      ...(o.readOnly ? { OPENCODE_CONFIG_CONTENT: openCodeReadOnly(Boolean(o.images)) } : {}),
    };
    const r = await this.sb.run({ workdir: o.workdir, command, env, timeoutMs: o.timeoutMs, network: true, input: o.prompt, readOnlyWorkdir: o.readOnly, ...imageMounts(o) });

    // One step is one model call; the answer is what the last step that said anything said.
    let texts: string[] = [];
    let fresh = true;
    let error = '';
    let steps = 0;
    let cost = 0;
    let input = 0;
    let out = 0;
    for (const line of r.stdout.split('\n')) {
      let ev: any;
      try {
        ev = JSON.parse(line);
      } catch {
        continue;
      }
      if (ev.type === 'step_start') fresh = true;
      if (ev.type === 'text' && ev.part?.text) {
        if (fresh) texts = [];
        fresh = false;
        texts.push(String(ev.part.text));
      }
      if (ev.type === 'step_finish' && ev.part) {
        const t = ev.part.tokens ?? {};
        steps++;
        cost += Number(ev.part.cost) || 0;
        input += (Number(t.input) || 0) + (Number(t.cache?.read) || 0) + (Number(t.cache?.write) || 0);
        out += (Number(t.output) || 0) + (Number(t.reasoning) || 0);
      }
      if (ev.type === 'error') error = String(ev.error?.data?.message ?? ev.error?.message ?? ev.error?.name ?? 'OpenCode failed');
    }
    const priced = cost > 0 || FREE_OPENCODE_MODEL.test(o.model);
    const usage: Usage | null = steps ? { ...(priced ? { costUsd: Math.round(cost * 1e9) / 1e9 } : {}), inputTokens: input, outputTokens: out, model: o.model } : null;
    const output = texts.join('\n');
    const ok = r.code === 0 && !r.timedOut && !error && output !== '';
    return { ok, exitCode: r.code, output: ok ? output : error || r.stderr.trim().slice(0, 2000) || output, usage, timedOut: r.timedOut, raw: `${r.stdout}\n--- stderr ---\n${r.stderr}` };
  }
}
