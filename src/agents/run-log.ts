// A run's events on disk: one JSON line each, appended as the agent works, so the dashboard can
// follow a running agent and show the same thing after it ends (or after a crash).

import fs from 'node:fs';
import path from 'node:path';
import type { RunEvent, RunEventBody } from '../api/types.ts';
import { redactor } from './events.ts';

const MAX_FIELD = 16_000;
const MAX_FILE = 4 * 1024 * 1024;
/** At most this much is read in one go; the reader asks again for the rest. */
const MAX_READ = 512 * 1024;

export const runEventsFile = (runsDir: string, runId: number): string => path.join(runsDir, `${runId}.events.jsonl`);

/** Appends one event. A log that cannot be written never stops the agent. */
export function appendRunEvent(file: string, event: RunEvent): number {
  const line = `${JSON.stringify(event)}\n`;
  try {
    fs.appendFileSync(file, line, { mode: 0o600 });
    return Buffer.byteLength(line);
  } catch {
    return 0;
  }
}

const short = (v: unknown): unknown => (typeof v === 'string' && v.length > MAX_FIELD ? `${v.slice(0, MAX_FIELD)}\n… (cut)` : v);

export class RunRecorder {
  private readonly file: string;
  private readonly limit: number;
  private size = 0;
  private full = false;

  constructor(file: string, limit = MAX_FILE) {
    this.file = file;
    this.limit = limit;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
    } catch {
      // appendRunEvent then writes nothing
    }
  }

  add(body: RunEventBody): void {
    // The result is always kept: it is how the run ended.
    if (this.full && body.type !== 'result') return;
    const event = Object.fromEntries(Object.entries(body).map(([k, v]) => [k, short(v)])) as RunEventBody;
    this.size += appendRunEvent(this.file, { ...event, at: new Date().toISOString() });
    if (!this.full && this.size > this.limit) {
      this.full = true;
      appendRunEvent(this.file, { type: 'cut', at: new Date().toISOString() });
    }
  }
}

/** The whole lines from byte `after` on, or null when there is no log for this run. */
export function readRunEvents(file: string, after: number): { events: RunEvent[]; next: number } | null {
  let fd: number;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return null;
  }
  try {
    const size = fs.fstatSync(fd).size;
    const from = Math.min(Math.max(0, after), size);
    const buf = Buffer.alloc(Math.min(MAX_READ, size - from));
    const n = fs.readSync(fd, buf, 0, buf.length, from);
    const end = buf.subarray(0, n).lastIndexOf(0x0a) + 1;
    const events: RunEvent[] = [];
    for (const l of buf.toString('utf8', 0, end).split('\n')) {
      if (!l) continue;
      try {
        events.push(JSON.parse(l) as RunEvent);
      } catch {
        // a damaged line is skipped
      }
    }
    return { events, next: from + end };
  } finally {
    fs.closeSync(fd);
  }
}

/** The final answer in a run's log. Runs from before events were saved have only this; the ledger keeps its first 500 characters. */
export function loggedResult(log: string): string | null {
  let text: string;
  try {
    text = fs.readFileSync(log, 'utf8');
  } catch {
    return null;
  }
  const marker = '\n===== output =====\n';
  const at = text.lastIndexOf(marker);
  if (at < 0) return null;
  let found: string | null = null;
  for (const line of text.slice(at + marker.length).split('\n--- stderr ---\n')[0]!.split('\n')) {
    try {
      const m = JSON.parse(line);
      if (m?.type === 'result' && typeof m.result === 'string') found = m.result;
      else if (m?.type === 'item.completed' && m.item?.type === 'agent_message' && typeof m.item.text === 'string') found = m.item.text;
    } catch {
      // Not a JSON line.
    }
  }
  return found === null ? null : redactor([])(found).slice(0, 20_000);
}
