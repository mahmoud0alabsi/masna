// What a run's events mean on screen, and one poller per watched run shared by everything that shows it.

import type { RunEvent, RunFeed, RunTodo, RunTool } from '@api/types.ts';

export type ToolState = 'running' | 'ok' | 'failed';
export type WatchRow =
  | { kind: 'prompt' | 'say' | 'think' | 'error'; at: string; text: string }
  | { kind: 'tool'; at: string; id: string; tool: RunTool; name: string; target: string; added?: number; removed?: number; diff?: string; state: ToolState; output?: string; lines?: number; endedAt?: string }
  | { kind: 'cut'; at: string };
export type ToolRow = Extract<WatchRow, { kind: 'tool' }>;

export interface FoldedRun {
  rows: WatchRow[];
  todo: RunTodo[];
  files: { path: string; added: number; removed: number }[];
  actions: number;
  model: string | null;
  /** The result line the agent ended with, when it has. */
  result: { ok: boolean; text?: string } | null;
}

export function foldRun(events: RunEvent[]): FoldedRun {
  const rows: WatchRow[] = [];
  const tools = new Map<string, ToolRow>();
  let todo: RunTodo[] = [];
  let model: string | null = null;
  let result: FoldedRun['result'] = null;
  for (const e of events) {
    if (e.type === 'prompt' || e.type === 'say' || e.type === 'think' || e.type === 'error') rows.push({ kind: e.type, at: e.at, text: e.text });
    else if (e.type === 'cut') rows.push({ kind: 'cut', at: e.at });
    else if (e.type === 'model') model = e.model;
    else if (e.type === 'todo') todo = e.items;
    else if (e.type === 'result') result = { ok: e.ok, ...(e.text ? { text: e.text } : {}) };
    else if (e.type === 'tool') {
      const { type: _t, ...rest } = e;
      const row: ToolRow = { kind: 'tool', state: 'running', ...rest };
      tools.set(e.id, row);
      rows.push(row);
    } else {
      const row = tools.get(e.id);
      if (row) Object.assign(row, { state: e.ok ? 'ok' : 'failed', endedAt: e.at, ...(e.output !== undefined ? { output: e.output } : {}), ...(e.lines !== undefined ? { lines: e.lines } : {}) });
    }
  }
  const files = new Map<string, { path: string; added: number; removed: number }>();
  for (const r of tools.values()) {
    if ((r.tool !== 'edit' && r.tool !== 'write') || r.state !== 'ok') continue;
    const f = files.get(r.target) ?? { path: r.target, added: 0, removed: 0 };
    f.added += r.added ?? 0;
    f.removed += r.removed ?? 0;
    files.set(r.target, f);
  }
  return { rows, todo, files: [...files.values()], actions: tools.size, model, result };
}

export const TOOL_WORDS: Record<RunTool, [verb: string, doing: string]> = {
  read: ['Read', 'Reading'], edit: ['Edit', 'Editing'], write: ['Write', 'Writing'], run: ['Run', 'Running'], search: ['Search', 'Searching for'], other: ['Use', 'Using'],
};

const firstLine = (s: string) => s.trim().split('\n')[0].slice(0, 140);

/** One line for "what is it doing now". */
export function doing(run: FoldedRun): string {
  const open = run.rows.filter((r): r is ToolRow => r.kind === 'tool' && r.state === 'running').at(-1);
  if (open) return `${TOOL_WORDS[open.tool][1]} ${open.tool === 'other' ? open.name : firstLine(open.target)}`.trim();
  const last = run.rows.at(-1);
  if (!last || last.kind === 'prompt') return 'Starting';
  if (last.kind === 'think') return 'Thinking';
  if (last.kind === 'say' || last.kind === 'error') return firstLine(last.text);
  return 'Working';
}

export interface FeedState {
  feed: RunFeed | null;
  events: RunEvent[];
  error: string | null;
}

const EMPTY: FeedState = { feed: null, events: [], error: null };
const PERIOD_MS = 1000;
const RETRY_MS = 4000;

type Get = (url: string) => Promise<RunFeed>;
/** Schedules once and returns the cancel. */
type Later = (fn: () => void, ms: number) => () => void;

export function createFeedStore(get: Get, later: Later) {
  const entries = new Map<string, { state: FeedState; subs: Set<() => void>; next: number; cancel: (() => void) | null; done: boolean; alive: boolean }>();

  const poll = (task: number, run: number, key: string) => {
    const e = entries.get(key);
    if (!e) return;
    e.cancel = null;
    const tell = () => e.subs.forEach((f) => f());
    get(`/api/tasks/${task}/runs/${run}/events?after=${e.next}`).then(
      (feed) => {
        if (!e.alive) return;
        const more = feed.next > e.next;
        e.next = feed.next;
        e.state = { feed, events: feed.events.length ? [...e.state.events, ...feed.events] : e.state.events, error: null };
        tell();
        // An ended run is read to the end, a page at a time.
        e.done = Boolean(feed.run.endedAt) && !more;
        if (!e.done) e.cancel = later(() => poll(task, run, key), feed.run.endedAt ? 0 : PERIOD_MS);
      },
      (err: Error) => {
        if (!e.alive) return;
        e.state = { ...e.state, error: err.message };
        tell();
        e.cancel = later(() => poll(task, run, key), RETRY_MS);
      },
    );
  };

  return {
    get: (task: number, run: number): FeedState => entries.get(`${task}/${run}`)?.state ?? EMPTY,
    watch(task: number, run: number, onChange: () => void): () => void {
      const key = `${task}/${run}`;
      let e = entries.get(key);
      if (!e) {
        e = { state: EMPTY, subs: new Set(), next: 0, cancel: null, done: false, alive: true };
        entries.set(key, e);
        e.subs.add(onChange);
        poll(task, run, key);
      } else e.subs.add(onChange);
      const mine = e;
      return () => {
        mine.subs.delete(onChange);
        if (mine.subs.size) return;
        mine.alive = false;
        mine.cancel?.();
        if (entries.get(key) === mine) entries.delete(key);
      };
    },
  };
}

/** A button of the run's panel: what it says, and what it does in full, for the tooltip and a screen reader. */
export interface PanelControl {
  text: string;
  label: string;
}

/**
 * The two controls in the head of an agent run's panel, which never do the same thing. Back
 * leaves the run and returns to the tab it was opened from, wherever the panel is. The other one
 * only changes the panel's size: it expands a side panel over the whole task, or brings an
 * expanded one back to the side. Closing is back's job alone.
 */
export function panelControls(full: boolean, tab: string): { back: PanelControl; size: PanelControl & { to: 'full' | 'side' } } {
  return {
    back: { text: tab, label: `Back to ${tab}: close this run` },
    size: full ? { text: 'Collapse', label: 'Collapse to the side panel', to: 'side' } : { text: 'Expand', label: 'Expand over the whole task', to: 'full' },
  };
}
