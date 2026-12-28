// History on the Insights page: the ledger's events as one list of plain lines, newest first,
// each with who did it and the task or pull request it belongs to. Pure, so the wording and the
// grouping are tested without a browser.

import type { LedgerView } from '@api/types.ts';
import { describeEvent, type EventKind, type Who } from './events.ts';

type LedgerEvent = LedgerView['events'][number];

export type { Who };

export interface HistoryItem {
  id: string;
  ts: string;
  project: string;
  who: Who;
  /** The name beside the dot: You, Masna, Build agent. */
  name: string;
  text: string;
  kind: EventKind;
  /** Where the line leads: the task when there is one, else the pull request. */
  ref: { href: string; label: string } | null;
  good?: boolean;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const prList = (prs: number[]) => {
  const shown = prs.slice(0, 3).map((n) => `#${n}`);
  return prs.length > 3 ? `${shown.join(', ')} and ${prs.length - 3} more` : shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0];
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type P = Record<string, any>;
const base = (project: string) => `/p/${encodeURIComponent(project)}`;

/** Who did one event, for the full record's dots. */
export function whoOf(e: LedgerEvent): Who {
  return describeEvent(e.type, e.payload, null).who;
}

/** Which task opened each pull request, read from the events that name both. Keys are "project#pr". */
export function taskOfPr(events: LedgerEvent[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const e of events) {
    const p = (e.payload ?? {}) as P;
    const task = typeof p.task === 'number' ? p.task : null;
    const pr = typeof p.pr === 'number' ? p.pr : null;
    if (e.type.startsWith('task.') && task !== null && pr !== null) map.set(`${e.project}#${pr}`, task);
  }
  return map;
}

/**
 * Newest first. Bookkeeping lines are left out, and a run of gate decisions next to each other
 * becomes one line, since the gate often judges every open pull request at once. `known` adds
 * pull requests whose task is known from elsewhere (the task list), as "project#pr" to task id.
 */
export function historyItems(events: LedgerEvent[], me: string | null, known: Map<string, number> = new Map(), nums: Record<number, number> = {}): HistoryItem[] {
  const tasks = new Map([...known, ...taskOfPr(events)]);
  const out: HistoryItem[] = [];
  const one = (e: LedgerEvent): HistoryItem => {
    const d = describeEvent(e.type, e.payload, me);
    const task = d.task ?? (d.pr !== null ? (tasks.get(`${e.project}#${d.pr}`) ?? null) : null);
    const ref =
      d.kind === 'settings'
        ? null
        : task !== null
          ? { href: `${base(e.project)}/tasks/${nums[task] ?? task}`, label: `#${nums[task] ?? task}` }
          : d.pr !== null
            ? { href: `${base(e.project)}/prs/${d.pr}`, label: `PR #${d.pr}` }
            : null;
    return { id: `e${e.seq}`, ts: e.ts, project: e.project, who: d.who, name: d.name, text: d.text, kind: d.kind, ref, ...(d.good ? { good: true } : {}) };
  };
  let run: LedgerEvent[] = [];
  const flush = () => {
    if (run.length === 1) out.push(one(run[0]));
    else if (run.length > 1) {
      const prs = [...new Set(run.map((e) => Number((e.payload as P).pr)))];
      const waiting = [...new Set(run.filter((e) => (e.payload as P).verdict === 'needs_human').map((e) => Number((e.payload as P).pr)))];
      if (prs.length === 1) out.push(one(run[0]));
      else
        out.push({
          id: `e${run[0].seq}`,
          ts: run[0].ts,
          project: run[0].project,
          who: 'masna',
          name: 'Masna',
          kind: 'prs',
          text: waiting.length
            ? `The gate judged ${plural(prs.length, 'pull request')}; ${waiting.length === prs.length ? 'all wait' : `${waiting.length} wait${waiting.length === 1 ? 's' : ''}`} for you: ${prList(waiting)}`
            : `The gate judged ${plural(prs.length, 'pull request')}: ${prList(prs)}`,
          ref: null,
        });
    }
    run = [];
  };
  for (const e of events) {
    if (e.type === 'gate.decision') {
      if (run.length && (dayKey(run[0].ts) !== dayKey(e.ts) || run[0].project !== e.project)) flush();
      run.push(e);
      continue;
    }
    if (describeEvent(e.type, e.payload, me).quiet) continue;
    flush();
    out.push(one(e));
  }
  flush();
  return out;
}

/** The local calendar day, for grouping. */
export function dayKey(ts: string): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** "Today", "Yesterday" or "Saturday 13 December" (with the year when it is not this year). */
export function dayLabel(ts: string, now: number): string {
  const d = new Date(ts);
  const today = new Date(now);
  if (dayKey(ts) === dayKey(today.toISOString())) return 'Today';
  if (dayKey(ts) === dayKey(new Date(now - 86_400_000).toISOString())) return 'Yesterday';
  const opts: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) };
  return d.toLocaleDateString('en-GB', opts).replace(',', '');
}

/** Groups items (already newest first) by day. */
export function byDay<T extends { ts: string }>(items: T[], now: number): { label: string; items: T[] }[] {
  const groups: { key: string; label: string; items: T[] }[] = [];
  for (const i of items) {
    const k = dayKey(i.ts);
    const g = groups.at(-1);
    if (g && g.key === k) g.items.push(i);
    else groups.push({ key: k, label: dayLabel(i.ts, now), items: [i] });
  }
  return groups.map(({ label, items }) => ({ label, items }));
}
