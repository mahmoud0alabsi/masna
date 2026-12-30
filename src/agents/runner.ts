// Coding agents run only inside a Docker container that sees one task's working
// copy and the one credential the project names. Nothing here uses a shell
// string: every process gets an argument list, and secrets travel in the child
// environment, never on a command line.

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import type { RunEventBody } from '../api/types.ts';
import { claudeLimits, type LimitReading, type LimitWindow } from '../limits.ts';
import { codexConversation, codexServerEvents } from './codex-server.ts';
import { OPENCODE_DONE, OPENCODE_NOTES_DRIVER } from './opencode-driver.ts';
import { claudeEvents, codexEvents, openCodeEvents, lineSplitter, redactor, type Translate } from './events.ts';
import { whileRunning } from './running.ts';
import type { Service } from '../policy.ts';
import { withServices } from './services.ts';
import { isFreeOpenCodeModel } from './kinds.ts';
import { sessionSandbox, type SessionTotals, type SessionUse, newSessionId } from './sessions.ts';
import { READ_FILES_SERVER } from './read-files.ts';
import { codexDomains, officialPagesHook, sitesOf, type WebAccess } from './web.ts';
import type { AgentRole, Usage } from '../tasks/types.ts';

export interface ExecOpts {
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  input?: string;
  /** Called with each chunk of stdout and stderr as it arrives (for progress); the result still has all of it. */
  onOutput?: (chunk: string) => void;
  /** Stdout alone, as it arrives, however long it gets. */
  onStdout?: (chunk: string) => void;
  /** Ends the process when aborted. */
  signal?: AbortSignal;
  /** Keeps stdin open after `input` and hands it over, to be written to and ended by the caller. */
  stdin?: (pipe: StdinPipe) => void;
}
export interface StdinPipe {
  write(text: string): void;
  end(): void;
}
export interface ExecResult {
  /** Why a service the run needs could not be used; the command did not run. */
  unavailable?: string;
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}
export type Exec = (cmd: string, args: string[], opts?: ExecOpts) => Promise<ExecResult>;

const MAX_OUTPUT = 8 * 1024 * 1024;

/** Where Windows programs look for their system, their settings and their plugins (docker's build is one). */
const WINDOWS_ENV = [
  'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'USERNAME', 'HOMEDRIVE', 'HOMEPATH',
  'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432',
];

/** What a process started here gets from Masna's own environment: enough to find Docker, and no secret. */
export function baseEnv(from: NodeJS.ProcessEnv = process.env, platform: string = process.platform): Record<string, string> {
  const windows = platform === 'win32';
  const base: Record<string, string> = { PATH: from.PATH ?? (windows ? '' : '/usr/bin:/bin'), HOME: from.HOME ?? (windows ? from.USERPROFILE : undefined) ?? os.tmpdir() };
  for (const k of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'LANG', ...(windows ? WINDOWS_ENV : [])]) if (from[k]) base[k] = from[k];
  return base;
}

/** Runs a process; env is added to a minimal base environment (PATH, HOME), not the whole parent env. */
export const realExec: Exec = (cmd, args, opts = {}) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: { ...baseEnv(), ...(opts.env ?? {}) }, stdio: ['pipe', 'pipe', 'pipe'], signal: opts.signal, windowsHide: true });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill('SIGKILL');
        }, opts.timeoutMs)
      : null;
    // Decoded by the stream, so a character split between two chunks stays whole.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      if (stdout.length < MAX_OUTPUT) stdout += d;
      opts.onOutput?.(String(d));
      opts.onStdout?.(String(d));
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
    if (!opts.stdin) return void child.stdin.end(opts.input ?? '');
    child.stdin.write(opts.input ?? '');
    opts.stdin({ write: (text) => void (!child.stdin.writableEnded && child.stdin.write(text)), end: () => void child.stdin.end() });
  });

export interface SandboxRun {
  workdir: string;
  command: string[];
  /** Variables to pass into the container: names go on the command line, values only in the child env. */
  env: Record<string, string>;
  timeoutMs: number;
  network: boolean;
  input?: string;
  /** Keeps stdin open after `input` (see ExecOpts.stdin). */
  stdin?: (pipe: StdinPipe) => void;
  onStdout?: (chunk: string) => void;
  /** Another image for this run only (default: the sandbox's image). */
  image?: string;
  mounts?: { host: string; container: string; readOnly: boolean }[];
  /** Empty writable folders that last as long as the container. */
  tmpfs?: string[];
  /** Mounts the working copy read-only, so nothing in the container can change it. */
  readOnlyWorkdir?: boolean;
  /** Started beside this run on a private network, and removed after it. */
  services?: Record<string, Service>;
}

/** What each agent container may use; the factory's workers settings set it (live). */
export const containerLimits = { cpus: 2, memoryGb: 4 };

export class Sandbox {
  private exec: Exec;
  readonly image: string;
  private prepare?: () => Promise<string | null>;

  /** `prepare` runs before each container: it says why the image cannot be used, or null. */
  constructor(exec: Exec, image: string, prepare?: () => Promise<string | null>) {
    this.exec = exec;
    this.image = image;
    this.prepare = prepare;
  }

  /** Whether Docker runs, with Linux containers: on Windows it can be switched to Windows ones, which run no agent. */
  async available(): Promise<boolean> {
    const r = await this.exec('docker', ['info', '--format', '{{.ServerVersion}} {{.OSType}}'], { timeoutMs: 15_000 });
    return r.code === 0 && !/ windows\s*$/.test(r.stdout);
  }

  async imagePresent(): Promise<boolean> {
    return (await this.exec('docker', ['image', 'inspect', this.image], { timeoutMs: 15_000 })).code === 0;
  }

  async run(o: SandboxRun): Promise<ExecResult> {
    // No await without one: a container must be listed as running at once, for shutdown.
    const why = this.prepare && !o.image ? await this.prepare() : null;
    if (why) return { code: 125, stdout: '', stderr: why, timedOut: false };
    if (!o.services || !Object.keys(o.services).length) return this.container(o, o.network ? 'bridge' : 'none');
    const r = await withServices(this.exec, o.services, (network) => this.container(o, network));
    return 'value' in r ? r.value : { code: 125, stdout: '', stderr: r.unavailable, timedOut: false, unavailable: r.unavailable };
  }

  private async container(o: SandboxRun, network: string): Promise<ExecResult> {
    const name = `sf-${crypto.randomBytes(6).toString('hex')}`;
    const uid = typeof process.getuid === 'function' ? `${process.getuid()}:${process.getgid!()}` : '1000:1000';
    const args = [
      'run', '--rm', '-i', '--name', name,
      '--network', network,
      '--memory', `${Math.round(containerLimits.memoryGb * 1024)}m`, '--cpus', String(containerLimits.cpus), '--pids-limit', '1024',
      '--user', uid, '-e', 'HOME=/tmp/home',
      '-v', `${o.workdir}:/work${o.readOnlyWorkdir ? ':ro' : ''}`, '-w', '/work',
    ];
    for (const t of o.tmpfs ?? []) args.push('--tmpfs', `${t}:mode=1777`);
    for (const m of o.mounts ?? []) args.push('-v', `${m.host}:${m.container}${m.readOnly ? ':ro' : ''}`);
    for (const k of Object.keys(o.env)) args.push('-e', k);
    args.push(o.image ?? this.image, ...o.command);
    const r = await whileRunning(name, () => this.exec('docker', args, { env: o.env, timeoutMs: o.timeoutMs, input: o.input, onStdout: o.onStdout, ...(o.stdin ? { stdin: o.stdin } : {}) }));
    if (r.timedOut) await this.exec('docker', ['kill', name], { timeoutMs: 15_000 });
    return r;
  }
}

export interface AgentResult {
  ok: boolean;
  exitCode: number;
  output: string;
  usage: Usage | null;
  /** What the agent said is left of its subscription plan, when it said. */
  limits?: LimitReading[];
  timedOut: boolean;
  /** A run in a session: the session's totals after it (`usage` is this run's own share). */
  sessionTotals?: SessionTotals;
  /** Raw stdout/stderr, for the transcript file. */
  raw: string;
}

/** Where an agent container finds the pictures of RunOptions.images. */
export const IMAGES_DIR = '/masna/screens';
const extraMounts = (o: RunOptions, session: ReturnType<typeof sessionSandbox>) => {
  const mounts = [...(o.images ? [{ host: o.images.dir, container: IMAGES_DIR, readOnly: true }] : []), ...(o.locked ?? []), ...session.mounts];
  return { ...(mounts.length ? { mounts } : {}), ...(session.tmpfs.length ? { tmpfs: session.tmpfs } : {}) };
};

/** An agent that reports a whole session's totals: this run's share of them. */
const since = (total: number | undefined, prior: number | undefined) => (total === undefined ? undefined : prior !== undefined && total >= prior ? Math.round((total - prior) * 1e9) / 1e9 : total);

export interface RunOptions {
  role: AgentRole;
  prompt: string;
  workdir: string;
  timeoutMs: number;
  readOnly: boolean;
  /** The model to run on; null or absent leaves the agent on its own default. */
  model?: string | null;
  /** How hard the model should think (`high`, …); null or absent leaves the agent on its own default. */
  effort?: string | null;
  /** Pictures the agent may look at: a host folder, mounted read-only at IMAGES_DIR, and the files in it. */
  images?: { dir: string; files: string[] };
  /** Files of the working copy the agent may read and not change, mounted over it. */
  locked?: { host: string; container: string; readOnly: true }[];
  /** Told what the agent is doing while it works (secrets already blanked). */
  onEvent?: (event: RunEventBody) => void;
  /** The project's say on page reading; absent: the trusted sites only. */
  web?: WebAccess;
  /** A saved conversation to start or continue. */
  session?: SessionUse;
  /** Handed a way to reach the agent while it works. Every agent takes it. */
  live?: (agent: AgentInput) => void;
}

export interface AgentInput {
  /** Gives the working agent what the person wrote; `stop` interrupts what it is doing first. False when its run is over. */
  send(text: string, stop: boolean): boolean;
}

/** A person's message to a working agent. Its last answer is what Masna reads, so it must be a whole one. */
const fromPerson = (text: string, stop: boolean) =>
  `${stop ? 'The person stopped you to say this' : 'A note from the person, while you work'}:\n\n${text}\n\n${stop ? 'Do as they say, then' : 'Take it into account, then'} finish what you were asked to do and answer in full, in the form you were asked for (including any JSON block).`;

/** One line of Claude Code's `--input-format stream-json`. */
const userLine = (text: string) => `${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`;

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

/**
 * Codex reads an API key from CODEX_API_KEY (and its app server from no variable at all): the key it is
 * given under any other name, OPENAI_API_KEY by default, would leave it signed out.
 */
function codexCredential(name: string, source: NodeJS.ProcessEnv | Record<string, string | undefined>): Record<string, string> {
  const env = credential(name, source);
  return env[name] && name !== 'CODEX_ACCESS_TOKEN' ? { ...env, CODEX_API_KEY: env[name] } : env;
}

/** Passes each stdout line on as events while the agent runs; `done` handles output that never streamed. */
function follow(o: RunOptions, translate: Translate, hide: (t: string) => string, onLine: (line: string) => void) {
  let streamed = false;
  const lines = lineSplitter((line) => {
    onLine(line);
    if (!o.onEvent) return;
    try {
      for (const event of translate(line)) {
        o.onEvent(Object.fromEntries(Object.entries(event).map(([k, v]) => [k, typeof v === 'string' ? hide(v) : Array.isArray(v) ? JSON.parse(hide(JSON.stringify(v))) : v])) as RunEventBody);
      }
    } catch {
      // showing the run must never break it
    }
  });
  return {
    onStdout: (chunk: string) => {
      streamed = true;
      lines.push(chunk);
    },
    done: (stdout: string) => {
      if (!streamed) lines.push(stdout);
      lines.flush();
    },
  };
}

/** The planner and the reviewers may look things up; the run that only writes down lessons may not. */
const onTheWeb = (o: RunOptions) => o.readOnly && o.role !== 'learn';

/**
 * A review or challenge run is one short process whose cached context nothing reads once it ends, so it
 * asks Claude Code for the five-minute cache: writing it costs less than the one-hour one.
 */
const cacheSettings = (o: RunOptions): Record<string, string> => (o.role === 'review' || o.role === 'challenge' ? { FORCE_PROMPT_CACHING_5M: '1' } : {});

/** Claude Code headless (`claude -p`), prompt on stdin, one JSON line per message on stdout. */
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
    const env = credential(this.credentialEnv, this.source);
    const hide = redactor(Object.values(env));
    // The last `result` line, kept as it streams past: a long run can outgrow the captured output.
    let parsed: any = null;
    // A run that takes messages can have several turns, each with its own token counts.
    let tokens = { input: 0, output: 0 };
    const session = sessionSandbox('claude-code', o.session);
    const limits = new Map<LimitWindow, LimitReading>();
    const once = async (thinking: boolean) => {
      parsed = null;
      tokens = { input: 0, output: 0 };
      let pipe: StdinPipe | null = null;
      let stops = 0;
      const command = ['claude', '-p', '--output-format', 'stream-json', '--verbose'];
      if (o.live) command.push('--input-format', 'stream-json');
      // Without this the newest models send their thinking blocks empty.
      if (thinking) command.push('--thinking-display', 'summarized');
      if (o.model) command.push('--model', o.model);
      if (o.effort) command.push('--effort', o.effort);
      if (o.images) command.push('--add-dir', IMAGES_DIR);
      if (o.session) command.push(o.session.resume ? '--resume' : '--session-id', o.session.id);
      if (o.readOnly) {
        // --tools is what there is at all; --allowedTools is what runs without asking, and nothing can be asked.
        const web = onTheWeb(o);
        command.push('--permission-mode', 'dontAsk', '--strict-mcp-config');
        command.push('--tools', ['Read', 'Grep', 'Glob', ...(web ? ['WebSearch', 'WebFetch'] : [])].join(','));
        command.push('--allowedTools', ['Read', 'Grep', 'Glob', ...(web ? ['WebSearch', ...(o.web?.any ? ['WebFetch'] : sitesOf(o.web).map((s) => `WebFetch(domain:${s})`))] : [])].join(','));
        // A rule names a whole site: official GitHub and Docker Hub pages are allowed by looking at the address.
        if (web && !o.web?.any) command.push('--settings', JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'WebFetch', hooks: [{ type: 'command', command: officialPagesHook() }] }] } }));
      } else command.push('--permission-mode', 'bypassPermissions');
      const translate = claudeEvents();
      // The turn a stop cut short ends in an error that is not the run's.
      let cut = false;
      const feed = follow(o, (line) => (cut ? [] : translate(line)), hide, (line) => {
        cut = false;
        if (line.includes('"rate_limit_event"')) for (const l of claudeLimits(line)) limits.set(l.window, l);
        if (!line.includes('"result"')) return;
        try {
          const v = JSON.parse(line);
          if (v?.type !== 'result') return;
          parsed = v;
          tokens.input += Number(v.usage?.input_tokens) || 0;
          tokens.output += Number(v.usage?.output_tokens) || 0;
          cut = stops > 0 && v.subtype === 'error_during_execution';
          stops = cut ? stops - 1 : 0;
          // Claude Code still answers what it already received, then ends.
          if (!cut) (pipe?.end(), (pipe = null));
        } catch {
          /* not JSON */
        }
      });
      const live = o.live
        ? {
            input: userLine(o.prompt),
            stdin: (opened: StdinPipe) => {
              pipe = opened;
              o.live!({
                send: (text, stop) => {
                  if (!pipe) return false;
                  if (stop) {
                    stops++;
                    pipe.write(`${JSON.stringify({ type: 'control_request', request_id: `stop-${Date.now()}`, request: { subtype: 'interrupt' } })}\n`);
                  }
                  pipe.write(userLine(fromPerson(text, stop)));
                  return true;
                },
              });
            },
          }
        : { input: o.prompt };
      const r = await this.sb.run({ workdir: o.workdir, command, env: { ...env, ...cacheSettings(o), ...session.env }, timeoutMs: o.timeoutMs, network: true, ...live, onStdout: feed.onStdout, readOnlyWorkdir: o.readOnly, ...extraMounts(o, session) });
      feed.done(r.stdout);
      pipe = null;
      return r;
    };
    let r = await once(true);
    // An agent image built before the flag existed.
    if (r.code !== 0 && r.stderr.includes("unknown option '--thinking-display'")) r = await once(false);
    const raw = hide(`${r.stdout}\n--- stderr ---\n${r.stderr}`);
    // Output that is not a stream (nothing typed `result`): its last line, as before.
    if (!parsed) {
      try {
        parsed = JSON.parse(r.stdout.trim().split('\n').pop() ?? '');
      } catch {
        /* not JSON: treated as failure below */
      }
    }
    const total = typeof parsed?.total_cost_usd === 'number' ? (parsed.total_cost_usd as number) : undefined;
    const cost = since(total, o.session?.prior.costUsd);
    const usage: Usage | null = parsed
      ? {
          ...(cost !== undefined ? { costUsd: cost } : {}),
          ...(parsed.usage?.input_tokens !== undefined ? { inputTokens: tokens.input || parsed.usage.input_tokens } : {}),
          ...(parsed.usage?.output_tokens !== undefined ? { outputTokens: tokens.output || parsed.usage.output_tokens } : {}),
          ...((mainModel(parsed.modelUsage) ?? o.model) ? { model: mainModel(parsed.modelUsage) ?? o.model! } : {}),
        }
      : null;
    const ok = r.code === 0 && !r.timedOut && parsed !== null && !parsed.is_error;
    const output = typeof parsed?.result === 'string' ? hide(parsed.result) : hide((r.stderr.trim() || r.stdout.trim()).slice(0, 2000));
    return { ok, exitCode: r.code, output: String(output), usage, ...(limits.size ? { limits: [...limits.values()] } : {}), timedOut: r.timedOut, raw, ...(o.session && total !== undefined ? { sessionTotals: { costUsd: total } } : {}) };
  }
}

/** Without a shell Codex has to be told where reading went. */
const CODEX_READING = 'You have no shell here. Read and search the repository with the tools of the `files` server; if they are not listed, search your tools for them.';

/**
 * What makes a Codex run read-only. Its own sandbox does not work inside Docker, so the shell and the
 * tools that run code are switched off, files are read through Masna's reader (the working copy is
 * mounted read-only too), and web search, when it has it, stays on the trusted sites.
 */
function codexReadOnly(web: boolean, access?: WebAccess): string[] {
  const config = [
    'features.shell_tool=false', 'features.unified_exec=false', 'features.code_mode_host=false', 'features.multi_agent=false',
    'mcp_servers.files.command="node"', `mcp_servers.files.args=${JSON.stringify(['-e', READ_FILES_SERVER, '/work'])}`,
    ...(web ? ['web_search="live"', ...(access?.any ? [] : [`tools.web_search={allowed_domains=${JSON.stringify(codexDomains(access))}}`])] : ['web_search="disabled"']),
  ];
  return config.flatMap((c) => ['-c', c]);
}

/**
 * Codex headless, prompt on stdin, JSON lines on stdout: `codex exec --json`, or its app server for a
 * run that takes notes while it works.
 */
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
    const session = sessionSandbox('codex', o.session);
    const resume = o.session?.resume ? ['resume'] : [];
    const command = ['codex', 'exec', ...resume, '--json', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', ...(o.readOnly ? codexReadOnly(onTheWeb(o), o.web) : []), ...(o.model ? ['--model', o.model] : []), ...(o.effort ? ['-c', `model_reasoning_effort="${o.effort}"`] : []), ...(o.images?.files ?? []).map((f) => `--image=${IMAGES_DIR}/${f}`), ...(o.session?.resume ? [o.session.id] : []), '-'];
    const env = codexCredential(this.credentialEnv, this.source);
    const hide = redactor(Object.values(env));
    if (o.live) return this.converse(o, env, hide, session);
    let output = '';
    let usage: Usage | null = null;
    let totals: SessionTotals | undefined;
    let error = '';
    const feed = follow(o, codexEvents(), hide, (line) => {
      let ev: any;
      try {
        ev = JSON.parse(line);
      } catch {
        return;
      }
      if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') output = String(ev.item.text ?? '');
      if (ev.type === 'thread.started' && ev.thread_id) o.session?.onId?.(String(ev.thread_id));
      if (ev.type === 'turn.completed' && ev.usage) {
        // On a resumed thread these are the thread's totals.
        const { input_tokens, output_tokens } = ev.usage;
        if (o.session) totals = { inputTokens: input_tokens, outputTokens: output_tokens };
        usage = { inputTokens: since(input_tokens, o.session?.prior.inputTokens), outputTokens: since(output_tokens, o.session?.prior.outputTokens), ...(o.model ? { model: o.model } : {}) };
      }
      if (ev.type === 'error' || ev.type === 'turn.failed') error = String(ev.message ?? ev.error?.message ?? 'Codex failed');
    });
    const r = await this.sb.run({ workdir: o.workdir, command, env: { ...env, ...session.env }, timeoutMs: o.timeoutMs, network: true, input: o.readOnly ? `${CODEX_READING}\n\n${o.prompt}` : o.prompt, onStdout: feed.onStdout, readOnlyWorkdir: o.readOnly, ...extraMounts(o, session) });
    feed.done(r.stdout);
    const ok = r.code === 0 && !r.timedOut && !error && output !== '';
    return { ok, exitCode: r.code, output: output || error || hide(r.stderr.slice(0, 2000)), usage, timedOut: r.timedOut, raw: hide(`${r.stdout}\n--- stderr ---\n${r.stderr}`), ...(totals ? { sessionTotals: totals } : {}) };
  }

  private async converse(o: RunOptions, env: Record<string, string>, hide: (t: string) => string, session: ReturnType<typeof sessionSandbox>): Promise<AgentResult> {
    const command = ['codex', 'app-server', ...(o.readOnly ? codexReadOnly(onTheWeb(o), o.web) : []), ...(o.effort ? ['-c', `model_reasoning_effort="${o.effort}"`] : [])];
    const talk = codexConversation({
      prompt: o.readOnly ? `${CODEX_READING}\n\n${o.prompt}` : o.prompt,
      images: (o.images?.files ?? []).map((f) => `${IMAGES_DIR}/${f}`),
      model: o.model,
      ...(o.session?.resume ? { resume: o.session.id } : {}),
      ...(env.CODEX_API_KEY ? { apiKey: env.CODEX_API_KEY } : {}),
      onThread: o.session?.onId,
    });
    const feed = follow(o, codexServerEvents(), hide, talk.line);
    const stdin = (opened: StdinPipe) => {
      talk.open(opened);
      o.live!({ send: (text, stop) => talk.send(fromPerson(text, stop), stop) });
    };
    const r = await this.sb.run({ workdir: o.workdir, command, env: { ...env, ...session.env }, timeoutMs: o.timeoutMs, network: true, stdin, onStdout: feed.onStdout, readOnlyWorkdir: o.readOnly, ...extraMounts(o, session) });
    feed.done(r.stdout);
    const { output, error, tokens, done } = talk.result;
    const usage: Usage | null = tokens
      ? { inputTokens: since(tokens.inputTokens, o.session?.prior.inputTokens), outputTokens: since(tokens.outputTokens, o.session?.prior.outputTokens), ...(o.model ? { model: o.model } : {}) }
      : null;
    const ok = r.code === 0 && !r.timedOut && done && !error && output !== '';
    return { ok, exitCode: r.code, output: hide(output || error || r.stderr.slice(0, 2000)), usage, timedOut: r.timedOut, raw: hide(`${r.stdout}\n--- stderr ---\n${r.stderr}`), ...(o.session && tokens ? { sessionTotals: tokens } : {}) };
  }
}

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
    const args = ['--format', 'json', '--model', o.model, ...(o.images?.files ?? []).map((f) => `--file=${IMAGES_DIR}/${f}`), ...(o.readOnly ? [] : ['--auto'])];
    // A run that takes notes goes through the driver, which needs the session's id to reach it.
    const command = o.live ? ['node', '-e', OPENCODE_NOTES_DRIVER] : ['opencode', 'run', '--standalone', ...args, ...(o.session ? ['--session', o.session.id] : [])];
    const session = sessionSandbox('opencode', o.session);
    const env = {
      ...credential(this.credentialEnv, this.source),
      // The image pins the version.
      OPENCODE_DISABLE_AUTOUPDATE: '1',
      ...session.env,
      ...(o.readOnly ? { OPENCODE_CONFIG_CONTENT: openCodeReadOnly(Boolean(o.images)) } : {}),
    };
    const hide = redactor(Object.values(credential(this.credentialEnv, this.source)));
    let pipe: StdinPipe | null = null;
    const feed = follow(o, openCodeEvents(), hide, (line) => {
      // Nothing more will run: the container can end.
      if (line === OPENCODE_DONE) (pipe?.end(), (pipe = null));
    });
    const live = o.live
      ? {
          input: `${JSON.stringify({ prompt: o.prompt, session: o.session?.id ?? newSessionId('opencode'), args })}\n`,
          stdin: (opened: StdinPipe) => {
            pipe = opened;
            o.live!({
              send: (text, stop) => {
                if (!pipe) return false;
                pipe.write(`${JSON.stringify({ note: fromPerson(text, stop), stop })}\n`);
                return true;
              },
            });
          },
        }
      : { input: o.prompt };
    const r = await this.sb.run({ workdir: o.workdir, command, env, timeoutMs: o.timeoutMs, network: true, ...live, onStdout: feed.onStdout, readOnlyWorkdir: o.readOnly, ...extraMounts(o, session) });
    feed.done(r.stdout);
    pipe = null;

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
      if (ev.type === 'masna_stopped') texts = [];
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
    const priced = cost > 0 || isFreeOpenCodeModel(o.model);
    const usage: Usage | null = steps ? { ...(priced ? { costUsd: Math.round(cost * 1e9) / 1e9 } : {}), inputTokens: input, outputTokens: out, model: o.model } : null;
    const output = texts.join('\n');
    const ok = r.code === 0 && !r.timedOut && !error && output !== '';
    return { ok, exitCode: r.code, output: ok ? output : error || r.stderr.trim().slice(0, 2000) || output, usage, timedOut: r.timedOut, raw: `${r.stdout}\n--- stderr ---\n${r.stderr}` };
  }
}
