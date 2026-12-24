// One `masna serve` per Masna home. Two engines on the same SQLite home would both take jobs and pay
// for the same agent runs twice, and the Mac app makes a second one easy to start by accident.
//
// The running engine keeps $MASNA_HOME/serve.json fresh. Masna may run in Docker with the same home
// mounted, where process ids and file locks mean nothing to the host, so the file says "still here"
// by its time: one that has not been renewed for STALE_MS belongs to an engine that is gone.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const LOCK_FILE = 'serve.json';
export const BEAT_MS = 4000;
export const STALE_MS = 15_000;

export interface ServeInfo {
  id: string;
  pid: number;
  /** The machine or container it runs on. */
  machine: string;
  port: number;
  beat: number;
}

export interface ServeLock {
  release(): void;
}

interface Deps {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  machine: string;
  pid: number;
  alive: (pid: number) => boolean;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function readServeInfo(home: string): ServeInfo | null {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(home, LOCK_FILE), 'utf8')) as ServeInfo;
    return typeof v?.id === 'string' && Number.isInteger(v.port) && Number.isFinite(v.beat) ? v : null;
  } catch {
    return null;
  }
}

/** Whether the engine that wrote the file still runs. */
export function isLive(info: ServeInfo, d: Pick<Deps, 'now' | 'machine' | 'pid' | 'alive'> = { now: Date.now, machine: os.hostname(), pid: process.pid, alive: processAlive }): boolean {
  if (Math.abs(d.now() - info.beat) > STALE_MS) return false;
  if (info.machine !== d.machine) return true; // another machine or container: only the time can tell
  // Same process id as ours: a restarted container, whose new engine got the old one's id.
  return info.pid !== d.pid && d.alive(info.pid);
}

/**
 * Takes the home for this engine, or returns the engine that has it. An engine that stopped without
 * cleaning up can look alive for a few seconds, so this waits that long before giving up.
 */
export async function acquireServeLock(home: string, port: number, over: Partial<Deps> = {}): Promise<{ lock: ServeLock } | { heldBy: ServeInfo }> {
  const d: Deps = { now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), machine: os.hostname(), pid: process.pid, alive: processAlive, ...over };
  fs.mkdirSync(home, { recursive: true });
  const file = path.join(home, LOCK_FILE);
  const id = crypto.randomUUID();
  const text = () => JSON.stringify({ id, pid: d.pid, machine: d.machine, port, beat: d.now() } satisfies ServeInfo);
  const first = readServeInfo(home);

  for (;;) {
    const held = readServeInfo(home);
    if (held && isLive(held, d)) {
      // Renewed since the first look, or on this machine with a live process: it really runs.
      if (held.machine === d.machine || held.id !== first?.id || held.beat !== first.beat) return { heldBy: held };
      await d.sleep(500);
      continue;
    }
    fs.rmSync(file, { force: true });
    try {
      fs.writeFileSync(file, text(), { flag: 'wx', mode: 0o600 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      continue; // another engine was faster: look again
    }
    // Two engines can both find an old file and the slower one remove the faster one's: the file decides.
    await d.sleep(100);
    if (readServeInfo(home)?.id === id) break;
  }

  const mine = () => readServeInfo(home)?.id === id;
  const timer = setInterval(() => {
    try {
      if (!mine()) return;
      fs.writeFileSync(`${file}.tmp`, text(), { mode: 0o600 });
      fs.renameSync(`${file}.tmp`, file); // never half-written for a reader
    } catch {
      // a full or unplugged disk: the next beat tries again
    }
  }, BEAT_MS);
  timer.unref();
  return {
    lock: {
      release: () => {
        clearInterval(timer);
        if (mine()) fs.rmSync(file, { force: true });
      },
    },
  };
}
