// Signing the agents in to Claude from the dashboard, for someone with no terminal.
//
// It runs the same `claude setup-token` as `masna agent login`, in the agents' own image. That
// program needs a terminal, so `script` gives it one inside the container and Masna talks to it over
// plain pipes: it reads the sign-in link, writes the code the person pastes, and reads the token.
// What the program prints never reaches a log, the dashboard or an error message: only the link does.

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import type { SignInView } from '../api/types.ts';
import { ANSI, findToken, hostUser } from './login.ts';
import { baseEnv, Sandbox, type Exec } from './runner.ts';
import { whileRunning } from './running.ts';

/** The part of a child process this uses (tests pass their own). */
export interface SignInProcess {
  stdin: { write(s: string): unknown; on(event: 'error', fn: () => void): unknown };
  stdout: { setEncoding(e: 'utf8'): unknown; on(event: 'data', fn: (d: string) => void): unknown };
  stderr: { setEncoding(e: 'utf8'): unknown; on(event: 'data', fn: (d: string) => void): unknown };
  on(event: 'close', fn: (code: number | null) => void): unknown;
  on(event: 'error', fn: (e: Error) => void): unknown;
  kill(): unknown;
}

const TIMEOUT_MS = 10 * 60_000;
/** Claude Code reads text and Enter that arrive together as one paste, so Enter follows a little later. */
const ENTER_AFTER_MS = 400;
/** The token counts as complete once nothing more was printed for this long. */
const SETTLE_MS = 1500;
const MAX_OUTPUT = 256 * 1024;

/**
 * Nothing of the host is mounted. The very wide terminal keeps the link and the token on one line
 * each, and the container ends by itself in 15 minutes should Masna not be there to stop it.
 */
export function signInArgs(image: string, uid: string, name: string): string[] {
  return [
    'run', '--rm', '-i', '--name', name, '--user', uid, '-e', 'HOME=/tmp/home', '-e', 'TERM=xterm-256color', image,
    'script', '-qefc', 'stty cols 2000 rows 50; exec timeout --foreground 15m claude setup-token', '/dev/null',
  ];
}

/** What the program printed as words: moves along a line become spaces, colours and the rest go. */
export function plainText(output: string): string {
  // eslint-disable-next-line no-control-regex
  return output.replace(/\x1b\[\d*G/g, ' ').replace(ANSI, '');
}

const CLAUDE_HOST = /(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/;

/** The last complete sign-in link in the output, or null. Only ever a page of Claude's own. */
export function findSignInUrl(output: string): string | null {
  // eslint-disable-next-line no-control-regex
  const links = [...output.matchAll(/\x1b\]8;[^;]*;(https:[^\x07\x1b]+)(?:\x07|\x1b\\)/g)].map((m) => m[1]);
  // Followed by a space or a line end, so a link that is still arriving does not count.
  if (!links.length) links.push(...[...plainText(output).matchAll(/https:\/\/\S+(?=\s)/g)].map((m) => m[0]));
  for (const link of links.reverse()) {
    try {
      const u = new URL(link);
      if (u.protocol === 'https:' && !u.username && CLAUDE_HOST.test(u.hostname) && u.pathname.includes('/oauth/')) return u.href;
    } catch {
      // not a link
    }
  }
  return null;
}

/** The code as it may be typed: one run of visible characters, so it can never press a key. Null when it is not. */
export function cleanCode(raw: unknown): string | null {
  const code = typeof raw === 'string' ? raw.trim() : '';
  return /^[\x21-\x7e]{6,2048}$/.test(code) ? code : null;
}

interface Run {
  /** The container, once started. */
  name: string | null;
  child: SignInProcess | null;
  /** What was printed since the last thing Masna sent. */
  out: string;
  timers: Set<NodeJS.Timeout>;
  /** Waits for the rest of the token. */
  settle: NodeJS.Timeout | null;
  saving: boolean;
}

export interface SignInDeps {
  exec: Exec;
  image: () => string;
  /** Builds the agents' image (or waits for the build that runs). An error in words, or null. */
  buildImage: () => Promise<string | null>;
  /** Stores the token. An error in words, or null. */
  save: (token: string) => Promise<string | null>;
  onChange: () => void;
  start?: (args: string[]) => SignInProcess;
  timeoutMs?: number;
  enterAfterMs?: number;
  settleMs?: number;
}

const RETRY = 'Start again, or paste a token instead.';

/** One sign-in at a time, shared by every open tab. */
export class ClaudeSignIn {
  view: SignInView | null = null;
  private run: Run | null = null;
  private readonly d: SignInDeps;

  constructor(d: SignInDeps) {
    this.d = d;
  }

  /** Starts one; with one already under way this does nothing, so two tabs share it. */
  start(): void {
    if (this.run) return;
    const run: Run = { name: null, child: null, out: '', timers: new Set(), settle: null, saving: false };
    this.run = run;
    this.show({ status: 'preparing', url: null, error: null });
    this.go(run).catch(() => this.end(run, `Could not start the sign-in. ${RETRY}`));
  }

  /** Types the code the person pasted. An error in words, or null. */
  code(raw: unknown): string | null {
    const run = this.run;
    if (!run?.child || this.view?.status !== 'waiting') return 'This sign-in is not waiting for a code. Start it again.';
    const code = cleanCode(raw);
    if (!code) return 'Paste the whole code the page shows, on one line and without spaces.';
    run.out = '';
    this.show({ ...this.view, status: 'checking', error: null });
    run.child.stdin.write(code);
    this.later(run, this.d.enterAfterMs ?? ENTER_AFTER_MS, () => run.child?.stdin.write('\r'));
    return null;
  }

  /** Stops it and forgets it (Cancel, a token pasted instead, or Masna stopping). */
  cancel(): void {
    if (this.run) this.finish(this.run, null);
    else if (this.view) this.show(null);
  }

  private show(v: SignInView | null): void {
    this.view = v;
    this.d.onChange();
  }

  private later(run: Run, ms: number, fn: () => void): NodeJS.Timeout {
    const t = setTimeout(() => {
      run.timers.delete(t);
      if (this.run === run) fn();
    }, ms);
    t.unref();
    run.timers.add(t);
    return t;
  }

  /** Ends the run: its timers and its container go, and `v` is what the dashboard shows. */
  private finish(run: Run, v: SignInView | null): void {
    if (this.run !== run) return;
    this.run = null;
    for (const t of run.timers) clearTimeout(t);
    run.out = '';
    if (run.name) {
      // Both: a container that does not exist yet cannot be killed, and stopping its client stops it from starting.
      run.child?.kill();
      void this.d.exec('docker', ['kill', run.name], { timeoutMs: 15_000 });
    }
    this.show(v);
  }

  private end(run: Run, error: string): void {
    this.finish(run, { status: 'failed', url: null, error });
  }

  private async go(run: Run): Promise<void> {
    const sb = new Sandbox(this.d.exec, this.d.image());
    if (!(await sb.available())) return this.end(run, 'Docker is not running. Start Docker Desktop, then try again.');
    if (!(await sb.imagePresent())) {
      const failed = await this.d.buildImage();
      if (failed) return this.end(run, failed);
      if (!(await sb.imagePresent())) return this.end(run, `The agents' image ${sb.image} is not on this computer, and Masna does not build it. ${RETRY}`);
    }
    if (this.run === run) this.launch(run, sb.image);
  }

  private launch(run: Run, image: string): void {
    const name = `sf-login-${crypto.randomBytes(6).toString('hex')}`;
    const args = signInArgs(image, hostUser(), name);
    const child: SignInProcess = this.d.start ? this.d.start(args) : spawn('docker', args, { env: baseEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    run.name = name;
    run.child = child;
    this.show({ status: 'starting', url: null, error: null });
    child.stdin.on('error', () => {}); // it may be gone already; `close` says so
    for (const s of [child.stdout, child.stderr]) {
      s.setEncoding('utf8');
      s.on('data', (d) => this.read(run, d));
    }
    void whileRunning(name, () => new Promise<void>((resolve) => {
      child.on('error', () => resolve());
      child.on('close', () => resolve());
    })).then(() => {
      if (this.run !== run) return;
      run.name = null; // --rm: the container is gone
      const token = findToken(run.out);
      if (token) return this.keep(run, token);
      this.end(run, `${this.view?.url ? 'The sign-in stopped before it was finished.' : 'The sign-in stopped before it showed a link.'} ${RETRY}`);
    });
    this.later(run, this.d.timeoutMs ?? TIMEOUT_MS, () => this.end(run, `The sign-in was open for more than ${Math.round((this.d.timeoutMs ?? TIMEOUT_MS) / 60_000)} minutes, so Masna stopped it. ${RETRY}`));
  }

  private read(run: Run, chunk: string): void {
    if (this.run !== run || !this.view) return;
    run.out = (run.out + chunk).slice(-MAX_OUTPUT);
    if (run.settle) {
      clearTimeout(run.settle);
      run.timers.delete(run.settle);
      run.settle = null;
    }
    if (findToken(run.out)) {
      // More of the token may still be on its way.
      run.settle = this.later(run, this.d.settleMs ?? SETTLE_MS, () => this.keep(run, findToken(run.out)!));
      return;
    }
    if (this.view.status === 'starting') {
      const url = findSignInUrl(run.out);
      if (url) this.show({ status: 'waiting', url, error: null });
      return;
    }
    if (this.view.status !== 'checking') return;
    const said = plainText(run.out);
    if (!this.view.error) {
      if (!/Press\s+Enter\s+to\s+retry/.test(said)) return;
      // Back to its question, so the next code can be typed.
      this.view = { ...this.view, error: /code/i.test(said)
        ? 'Claude did not accept that code. Open the link again to get a new one, then paste it here.'
        : 'Claude could not finish the sign-in. Open the link again to get a new code, then paste it here.' };
      run.out = '';
      run.child!.stdin.write('\r');
    } else if (/Paste\s+code/i.test(said)) {
      run.out = '';
      this.show({ ...this.view, status: 'waiting' });
    }
  }

  private keep(run: Run, token: string): void {
    if (run.saving) return;
    run.saving = true;
    void this.d.save(token).catch(() => `The token could not be saved. ${RETRY}`).then((error) => {
      if (error) this.end(run, error);
      else this.finish(run, { status: 'done', url: null, error: null });
    });
  }
}
