// The plan's figures as of now, asked of Claude Code on this machine with `claude -p /usage`, so work
// done outside Masna counts too. It uses Claude Code's own sign-in: Masna never touches its token,
// and no model is called. The text is made for people and may change, and then nothing is read and
// the figures stay those of the last run.

import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import type { LimitReading, LimitWindow } from './limits.ts';

const EVERY = 55_000;
const TIMEOUT = 20_000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const LINES: [RegExp, LimitWindow][] = [
  [/^Current session:\s*(\d+)% used\s*·\s*resets (.+?) \(UTC\)/m, '5h'],
  [/^Current week \(all models\):\s*(\d+)% used\s*·\s*resets (.+?) \(UTC\)/m, 'week'],
];

/** "Jan 2, 2027 at 2am", "Dec 29 at 2:30pm" or "2:30pm", in UTC: the next such moment. */
function resetTime(text: string, now: number): string | null {
  const m = /^(?:([A-Za-z]{3})[a-z]* (\d{1,2})(?:, (\d{4}))?(?: at|,) )?(\d{1,2})(?::(\d{2}))?\s*([ap]m)$/i.exec(text.trim());
  if (!m) return null;
  const [, mon, day, year, hour, min, half] = m;
  const h = (Number(hour) % 12) + (half!.toLowerCase() === 'pm' ? 12 : 0);
  const today = new Date(now);
  const month = mon ? MONTHS.indexOf(mon.toLowerCase()) : today.getUTCMonth();
  if (month < 0) return null;
  const at = (y: number, extraDays = 0) => Date.UTC(y, month, (day ? Number(day) : today.getUTCDate()) + extraDays, h, Number(min ?? 0));
  const y = year ? Number(year) : today.getUTCFullYear();
  let t = at(y);
  // A date without its year, or a time without its date, that is well behind us is the coming one.
  if (!mon && t < now - 3600_000) t = at(y, 1);
  if (mon && !year && t < now - 30 * 86400_000) t = at(y + 1);
  return new Date(t).toISOString();
}

export function parseUsage(text: string, now: number): LimitReading[] {
  return LINES.flatMap(([line, window]) => {
    const m = line.exec(text);
    const resetsAt = m && resetTime(m[2]!, now);
    return resetsAt ? [{ window, used: Math.min(100, Number(m![1])), resetsAt }] : [];
  });
}

/** Claude Code's answer to `/usage`, or null when it is not installed or does not answer. */
function ask(): Promise<string | null> {
  const env: NodeJS.ProcessEnv = { ...process.env, TZ: 'UTC' };
  // A key or token here would be asked about instead of the plan this machine is signed in to.
  for (const name of Object.keys(env)) if (/^(ANTHROPIC_|CLAUDE)/.test(name) && name !== 'CLAUDE_CONFIG_DIR') delete env[name];
  // An app started from the Dock has a short PATH, so the usual places are tried too.
  const places = ['claude', path.join(os.homedir(), '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'];
  const args = ['-p', '/usage', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence'];
  return new Promise((done) => {
    const attempt = (i: number) => {
      const child = execFile(places[i]!, args, { cwd: os.tmpdir(), env, timeout: TIMEOUT }, (error, stdout) => {
        if (error?.code === 'ENOENT' && i + 1 < places.length) return attempt(i + 1);
        done(error ? null : stdout);
      });
      child.stdin?.end();
    };
    attempt(0);
  });
}

export interface PlanReading {
  readings: LimitReading[];
  at: string;
}

export type PlanReader = () => Promise<PlanReading | null>;

/** Asks at most once a minute, however many pages are open; in between, the last answer. */
export function planReader(run: () => Promise<string | null> = ask, now: () => number = Date.now): PlanReader {
  let asked = -Infinity;
  let last: PlanReading | null = null;
  let pending: Promise<PlanReading | null> | null = null;
  return () => {
    if (pending) return pending;
    if (now() - asked < EVERY) return Promise.resolve(last);
    asked = now();
    pending = run()
      .then((text) => {
        const readings = text ? parseUsage(text, now()) : [];
        if (readings.length) last = { readings, at: new Date(now()).toISOString() };
        return last;
      })
      .catch(() => last)
      .finally(() => (pending = null));
    return pending;
  };
}
