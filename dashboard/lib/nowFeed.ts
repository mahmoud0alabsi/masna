// What the task page's Now tab lists while an agent works: the last few things the agent did, one
// line each, and how far it is through its own list. Pure, so each rule is unit-tested.

import type { RunTodo } from '@api/types.ts';
import type { FoldedRun, ToolRow } from './watch.ts';

export interface FeedLine {
  /** Milliseconds since the run started. */
  atMs: number;
  /** One word for what it was: read, edit, run, search, use, note, error. */
  kind: string;
  text: string;
  added?: number;
  removed?: number;
  /** The step going on now. */
  current?: boolean;
}

const KIND: Record<ToolRow['tool'], string> = { read: 'read', edit: 'edit', write: 'edit', run: 'run', search: 'search', other: 'use' };
const firstLine = (s: string, max: number) => {
  const line = s.trim().split('\n')[0];
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/**
 * The run's latest steps, oldest first: what it read, changed and ran, and what it said. Its
 * prompt and its thinking are left out; they are in the full view. The last line is the current
 * one while a tool is still running.
 */
export function feedLines(run: FoldedRun, startedAt: string, max = 7): FeedLine[] {
  const start = Date.parse(startedAt);
  const lines: FeedLine[] = [];
  for (const r of run.rows) {
    const atMs = Math.max(0, Date.parse(r.at) - start);
    if (r.kind === 'tool') {
      lines.push({
        atMs, kind: KIND[r.tool], text: r.tool === 'other' ? [r.name, firstLine(r.target, 120)].filter(Boolean).join(' ') : firstLine(r.target, 140),
        ...(r.added ? { added: r.added } : {}), ...(r.removed ? { removed: r.removed } : {}), ...(r.state === 'running' ? { current: true } : {}),
      });
    } else if (r.kind === 'say' && r.text.trim()) lines.push({ atMs, kind: 'note', text: firstLine(r.text, 220) });
    else if (r.kind === 'error') lines.push({ atMs, kind: 'error', text: firstLine(r.text, 220) });
  }
  const last = lines.slice(-max);
  // Only the latest running step is "now": an earlier one still open is a tool that never reported back.
  return last.map((l, i) => (l.current && i !== last.length - 1 ? { ...l, current: undefined } : l)).map(({ current, ...l }) => (current ? { ...l, current } : l));
}

/** "3:40" since the run started; "1:02:05" past an hour. */
export function feedClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** The agent's own list of steps with how many are done; null when it keeps none. */
export function todoProgress(todo: RunTodo[]): { items: RunTodo[]; done: number } | null {
  return todo.length ? { items: todo, done: todo.filter((t) => t.status === 'done').length } : null;
}
