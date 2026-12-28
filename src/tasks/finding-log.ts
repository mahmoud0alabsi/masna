// Every finding of a task, by the review round that raised it and the round that closed it. A reviewer's
// finding is closed only by a reviewer saying it is fixed; Masna's own checks close when they stop firing.

import { findingKey } from './asks.ts';
import type { Finding } from './types.ts';

export const findingLogKey = (taskId: number) => `finding_log:${taskId}`;

export interface LoggedFinding {
  /** Stable within the task: how the reviewer of a later round names it. */
  id: number;
  finding: Finding;
  by: 'review' | 'check';
  raised: number;
  status: 'open' | 'fixed';
  closed?: number;
}

export interface FindingLog {
  rounds: { n: number; at: string; tree: string | null; reviewed: boolean }[];
  items: LoggedFinding[];
}

export interface RoundInput {
  at: string;
  /** The code that was looked at: the same code reviewed again replaces its round. */
  tree: string | null;
  /** A reviewer read the change this round. */
  reviewed: boolean;
  review: Finding[];
  checks: Finding[];
  /** What the reviewer said about findings of earlier rounds, by id. */
  earlier: Map<number, 'fixed' | 'open'>;
}

export const emptyLog = (): FindingLog => ({ rounds: [], items: [] });

/** A check's output changes from run to run; its first line says which check it is. */
const keyOf = (by: LoggedFinding['by'], f: Finding) => (by === 'check' ? `${f.file ?? ''}|${f.message.split('\n')[0]}` : findingKey(f));

/** The reviewer findings of earlier rounds that nobody has called fixed: they are still findings. */
export function carriedOver(log: FindingLog, earlier: Map<number, 'fixed' | 'open'>): Finding[] {
  return log.items.filter((i) => i.by === 'review' && i.status === 'open' && earlier.get(i.id) !== 'fixed').map((i) => i.finding);
}

export function recordRound(log: FindingLog, r: RoundInput): FindingLog {
  const last = log.rounds.at(-1);
  const redo = Boolean(last && r.tree && last.tree === r.tree);
  const rounds = redo ? log.rounds.slice(0, -1) : log.rounds;
  const n = rounds.length + 1;
  const items: LoggedFinding[] = log.items
    .filter((i) => i.raised < n)
    .map((i) => (i.closed !== undefined && i.closed >= n ? { id: i.id, finding: i.finding, by: i.by, raised: i.raised, status: 'open' } : { ...i }));
  const found = [...r.review.map((finding) => ({ finding, by: 'review' as const })), ...r.checks.map((finding) => ({ finding, by: 'check' as const }))];
  const seen = new Set<LoggedFinding>();
  let next = items.reduce((m, i) => Math.max(m, i.id), 0);
  for (const { finding, by } of found) {
    const open = items.find((i) => i.by === by && i.status === 'open' && keyOf(by, i.finding) === keyOf(by, finding));
    if (open) {
      open.finding = finding;
      seen.add(open);
      continue;
    }
    const item: LoggedFinding = { id: ++next, finding, by, raised: n, status: 'open' };
    items.push(item);
    seen.add(item);
  }
  for (const i of items) {
    if (i.status !== 'open' || i.raised === n) continue;
    const fixed = i.by === 'check' ? !seen.has(i) : r.reviewed && r.earlier.get(i.id) === 'fixed';
    if (fixed) Object.assign(i, { status: 'fixed', closed: n });
  }
  return { rounds: [...rounds, { n, at: r.at, tree: r.tree, reviewed: r.reviewed }], items };
}
