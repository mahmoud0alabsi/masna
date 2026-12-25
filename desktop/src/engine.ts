// The engine the app starts itself: `masna serve` in a process of its own, on Electron's Node.
import fs from 'node:fs';
import path from 'node:path';
import { askHealth } from './find-engine.ts';

/** The part of Electron's UtilityProcess this uses (tests pass their own). */
export interface Child {
  stdout: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
  kill(): boolean;
  postMessage(message: unknown): void;
  once(event: 'exit', cb: (code: number) => void): unknown;
}
export type Fork = (file: string, args: string[], o: { env: Record<string, string>; cwd: string; stdio: 'pipe' }) => Child;

const START_MS = 30_000;
/** The engine gives itself 5 seconds to finish; a little more, then stop waiting. */
const STOP_MS = 7000;
const TAIL = 4000;

export class Engine {
  readonly port: number;
  private readonly child: Child;
  private readonly exit: Promise<number>;
  private tail = '';
  private stopping = false;
  private gone = false;

  private constructor(o: { fork: Fork; cli: string; home: string; port: number; env: Record<string, string>; logFile: string }) {
    this.port = o.port;
    fs.mkdirSync(path.dirname(o.logFile), { recursive: true });
    if (fs.existsSync(o.logFile)) fs.renameSync(o.logFile, `${o.logFile}.old`);
    const log = fs.createWriteStream(o.logFile, { mode: 0o600 });
    log.on('error', () => {}); // a full disk must not stop Masna
    this.child = o.fork(o.cli, ['serve', '--host', '127.0.0.1', '--port', String(o.port)], {
      env: { ...o.env, MASNA_HOME: o.home, MASNA_DESKTOP: '1' },
      cwd: path.dirname(o.cli),
      stdio: 'pipe',
    });
    for (const stream of [this.child.stdout, this.child.stderr]) {
      stream?.on('data', (d) => {
        log.write(d);
        this.tail = (this.tail + String(d)).slice(-TAIL);
      });
    }
    this.exit = new Promise((resolve) => {
      this.child.once('exit', (code) => {
        this.gone = true;
        log.end();
        resolve(code);
      });
    });
  }

  /** Starts it and waits until it answers. Rejects with what it printed when it cannot start. */
  static async start(o: {
    fork: Fork;
    cli: string;
    home: string;
    port: number;
    env: Record<string, string>;
    logFile: string;
    onCrash: (output: string) => void;
    ask?: (port: number) => Promise<unknown>;
    timeoutMs?: number;
  }): Promise<Engine> {
    const e = new Engine(o);
    const ask = o.ask ?? askHealth;
    const until = Date.now() + (o.timeoutMs ?? START_MS);
    while (!e.gone && !(await ask(o.port))) {
      if (Date.now() > until) {
        await e.stop();
        throw new Error(e.tail.trim() || 'Masna did not answer in time.');
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    if (e.gone) throw new Error(e.tail.trim() || 'Masna stopped while starting.');
    void e.exit.then(() => {
      if (!e.stopping) o.onCrash(e.tail.trim());
    });
    return e;
  }

  /** Asks it to stop and waits: it stops its agents' containers and closes its database. */
  async stop(windows = process.platform === 'win32'): Promise<void> {
    this.stopping = true;
    if (this.gone) return;
    // On Windows kill() ends it on the spot, before it could do either; the engine listens for this there.
    if (windows) this.child.postMessage('stop');
    else this.child.kill();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.exit, new Promise((r) => (timer = setTimeout(r, STOP_MS)))]);
    clearTimeout(timer);
    if (windows && !this.gone) this.child.kill();
  }
}
