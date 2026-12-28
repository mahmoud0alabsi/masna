// The ledger grouped into stories: each PR, each task without a PR, settings, and the rest.
// Groups keep the ledger's order (newest first) and sort by their newest event.

import type { LedgerView } from '@api/types.ts';

type LedgerEvent = LedgerView['events'][number];

export interface LedgerGroup {
  key: string;
  kind: 'pr' | 'task' | 'settings' | 'other';
  /** The PR or task number, for links and the story filter. */
  n: number | null;
  title: string;
  events: LedgerEvent[];
}

const SETTINGS = /^(config|kill|tier|workers|github_app|enforce\.(tier|kill))[._]/;

export function refsOf(e: LedgerEvent): { pr: number | null; task: number | null } {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return { pr: num(p.pr) ?? num(p.prNumber), task: num(p.task) ?? num(p.taskId) };
}

export function groupEvents(events: LedgerEvent[], nums: Record<number, number> = {}): LedgerGroup[] {
  const groups = new Map<string, LedgerGroup>();
  for (const e of events) {
    const { pr, task } = refsOf(e);
    const kind: LedgerGroup['kind'] = pr !== null ? 'pr' : task !== null ? 'task' : SETTINGS.test(e.type) ? 'settings' : 'other';
    const n = kind === 'pr' ? pr : kind === 'task' ? task : null;
    const key = `${kind}:${n ?? ''}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, kind, n, title: kind === 'pr' ? `PR #${n}` : kind === 'task' ? `Task #${nums[n!] ?? n}` : kind === 'settings' ? 'Settings' : 'Other', events: [] };
      groups.set(key, g);
    }
    const t = (e.payload as Record<string, unknown> | null)?.title;
    if (typeof t === 'string' && t && (kind === 'pr' || kind === 'task') && !g.title.includes('·')) g.title = `${g.title} · ${t}`;
    g.events.push(e);
  }
  return [...groups.values()];
}
