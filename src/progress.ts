// Progress for CLI commands that wait on Docker, GitHub or Linear, so the terminal never sits
// silent. On a terminal it is one line on stderr: a spinner, what Masna is doing now, and how long
// that step has taken ("⠹ Checking Docker… 4s"). The line is cleared before results print, so
// stdout stays exactly as it was. Off when stderr is not a terminal (pipes, CI, coding agents) or
// for --json, so scripts see no change.

export interface Progress {
  /** Shows what is happening now. The step's timer starts again. */
  step(label: string): void;
  /** Clears the line; the next step() shows it again. */
  done(): void;
  /** step(label), wait, then done(). */
  track<T>(label: string, work: Promise<T> | (() => Promise<T>)): Promise<T>;
}

export interface ProgressStream {
  isTTY?: boolean;
  columns?: number;
  write(s: string): unknown;
}

import { colors, colorWanted } from './ui.ts';

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

export const silentProgress: Progress = {
  step() {},
  done() {},
  track: (_label, work) => (typeof work === 'function' ? work() : work),
};

/** Seconds as "4s" or "1m 05s"; nothing under a second, so quick steps show no number. */
export function elapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 1) return '';
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

/** The line as it is drawn, cut to the terminal's width so it never wraps. */
export function progressLine(frame: number, label: string, ms: number, columns = 80): string {
  const t = elapsed(ms);
  const line = `${FRAMES[frame % FRAMES.length]} ${label}…${t ? ` ${t}` : ''}`;
  const max = Math.max(10, columns - 1);
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export function terminalProgress(
  stream: ProgressStream = process.stderr,
  o: { enabled?: boolean; now?: () => number; intervalMs?: number; color?: boolean } = {},
): Progress {
  const enabled = o.enabled ?? (Boolean(stream.isTTY) && process.env.TERM !== 'dumb');
  if (!enabled) return silentProgress;
  const now = o.now ?? Date.now;
  let label = '';
  let started = 0;
  let frame = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  const c = colors(o.color ?? colorWanted(stream));
  const draw = () => {
    const line = progressLine(frame++, label, now() - started, stream.columns || 80);
    stream.write(`\r\x1b[2K${c.cyan(line[0])}${line.slice(1)}`);
  };
  const p: Progress = {
    step(next) {
      label = next;
      started = now();
      draw();
      if (!timer) {
        timer = setInterval(draw, o.intervalMs ?? 100);
        timer.unref?.();
      }
    },
    done() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
      stream.write('\r\x1b[2K');
    },
    async track(next, work) {
      p.step(next);
      try {
        return await (typeof work === 'function' ? work() : work);
      } finally {
        p.done();
      }
    },
  };
  return p;
}

/**
 * The step a `docker build` is on, from a chunk of its output: BuildKit's "#7 [3/6] RUN npm ci"
 * or the classic builder's "Step 3/6 : RUN npm ci". Null when the chunk names no step.
 */
export function buildStep(chunk: string): string | null {
  let found: string | null = null;
  for (const raw of chunk.split(/\r?\n/)) {
    const line = raw.trim();
    const kit = /^#\d+ (\[[^\]]*\d+\/\d+\] .+)$/.exec(line);
    const classic = /^Step (\d+\/\d+) : (.+)$/.exec(line);
    if (kit) found = kit[1];
    else if (classic) found = `[${classic[1]}] ${classic[2]}`;
  }
  return found ? found.replace(/\s+/g, ' ') : null;
}
