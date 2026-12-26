// The numbers at the top of the Insights page, for one project or all of them, for this month or
// the last 7 days. Everything is counted from what the ledger already records: the gate's
// decisions, merge outcomes, spend rows and the events with a person's answer in them.

import type { LedgerEvent } from '../ledger.ts';
import { EnforceState } from '../enforce/state.ts';
import type { InsightsPeriod, InsightsView } from './types.ts';
import type { ApiDeps } from './views.ts';

const DAY = 24 * 3600_000;
/** A wait that began longer ago than this before the period is not looked for. */
const LOOK_BACK = 30 * DAY;

/** The events that start or end a wait for the person. */
export const WAIT_EVENTS = [
  'task.planned', 'task.plan_stale', 'task.approved', 'task.revise_requested', 'task.cancelled',
  'task.tests_waiting', 'task.tests_approved', 'task.tests_kept', 'task.tests_revise',
  'gate.decision', 'enforce.approved', 'enforce.merged', 'pr.outcome',
];

export interface Wait {
  kind: 'plan' | 'tests' | 'pr';
  from: string;
  to: string;
  ms: number;
}

/**
 * Each time something waited for the person and the person answered: a plan sent for approval
 * until it was approved or sent back, tests held for approval until the answer, and a pull request
 * the gate had judged (CI done, nothing blocking) until the person approved it in Masna.
 * A plan the workflow approved by itself, and a pull request Masna or GitHub merged with no
 * approval in Masna, are not the person's time and are left out. Events are oldest first.
 */
export function reviewWaits(events: LedgerEvent[]): Wait[] {
  const out: Wait[] = [];
  const open = new Map<string, string>();
  const end = (key: string, kind: Wait['kind'], to: string) => {
    const from = open.get(key);
    open.delete(key);
    if (from) out.push({ kind, from, to, ms: Math.max(0, Date.parse(to) - Date.parse(from)) });
  };
  for (const e of events) {
    const pl = (e.payload ?? {}) as Record<string, unknown>;
    const person = typeof pl.by === 'string' && pl.by !== '' && pl.by !== 'github' && pl.by !== 'masna';
    const plan = `${e.project} plan ${String(pl.task)}`;
    const tests = `${e.project} tests ${String(pl.task)}`;
    const pr = `${e.project} pr ${String(pl.pr ?? pl.prNumber)}`;
    switch (e.type) {
      case 'task.planned':
        // A second plan after changes were asked for is a new question, asked now.
        open.set(plan, e.ts);
        break;
      case 'task.plan_stale':
        open.delete(plan);
        break;
      case 'task.approved':
        // The workflow can start a build with no person ("via: workflow").
        if (person && pl.via !== 'workflow') end(plan, 'plan', e.ts);
        else open.delete(plan);
        break;
      case 'task.revise_requested':
        if (person) end(plan, 'plan', e.ts);
        else open.delete(plan);
        break;
      case 'task.cancelled':
        open.delete(plan);
        open.delete(tests);
        break;
      case 'task.tests_waiting':
        open.set(tests, e.ts);
        break;
      case 'task.tests_approved':
      case 'task.tests_kept':
      case 'task.tests_revise':
        if (person) end(tests, 'tests', e.ts);
        else open.delete(tests);
        break;
      case 'gate.decision':
        // Ready for a person once CI is done and nothing blocks; a new head waiting for CI is not.
        if (pl.verdict === 'needs_human' || pl.verdict === 'would_auto_merge') {
          if (!open.has(pr)) open.set(pr, e.ts);
        } else open.delete(pr);
        break;
      case 'enforce.approved':
        if (person) end(pr, 'pr', e.ts);
        break;
      case 'enforce.merged':
        open.delete(pr);
        break;
      case 'pr.outcome':
        // Merged or closed on GitHub: Masna cannot tell who did it, so it is not counted.
        if (pl.state !== 'open') open.delete(pr);
        break;
      default:
    }
  }
  return out;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

/** Where a period starts: the first of this UTC month, or 7 days ago. */
export function periodStart(period: InsightsPeriod, now: number): number {
  if (period === 'week') return now - 7 * DAY;
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

export async function insightsView(d: ApiDeps, project: string | undefined, period: InsightsPeriod): Promise<InsightsView> {
  const now = (d.now ?? Date.now)();
  const ledger = d.service.ledger;
  const from = periodStart(period, now);
  const fromIso = new Date(from).toISOString();
  const toIso = new Date(now).toISOString();
  const ids = project ? [project] : d.service.cfg.projects.map((p) => p.id);
  const state = d.service.enforce?.state ?? new EnforceState(ledger, {});

  const [judged, outcomes, spend, events] = await Promise.all([
    ledger.judgedBetween(fromIso, toIso, project),
    ledger.outcomes(project),
    d.spend.between(fromIso, toIso, project),
    ledger.eventsBetween(new Date(from - LOOK_BACK).toISOString(), toIso, { project, types: WAIT_EVENTS }),
  ]);

  const today = Math.floor(now / DAY);
  let firstDay = Infinity;
  const alone = new Set<string>();
  for (const id of ids) {
    const first = await ledger.firstDecisionAt(id);
    if (first) firstDay = Math.min(firstDay, Math.floor(Date.parse(first) / DAY));
    for (const n of await state.autoMerged(id)) alone.add(`${id}#${n}`);
  }
  const daily: (number | null)[] = Array.from({ length: 14 }, (_, i) => (today - 13 + i < firstDay ? null : 0));
  let merged = 0;
  let mergedAlone = 0;
  for (const [key, o] of outcomes) {
    if (o.state !== 'merged' || !o.mergedAt || !ids.includes(o.project)) continue;
    const at = Date.parse(o.mergedAt);
    const i = Math.floor(at / DAY) - (today - 13);
    if (i >= 0 && i < 14) daily[i] = (daily[i] ?? 0) + 1;
    if (at < from || at > now) continue;
    merged++;
    if (alone.has(key)) mergedAlone++;
  }

  const waits = reviewWaits(events).filter((w) => Date.parse(w.to) >= from);
  const count = (k: Wait['kind']) => waits.filter((w) => w.kind === k).length;

  return {
    project: project ?? null,
    period,
    from: fromIso,
    to: toIso,
    judged,
    merged,
    mergedAlone,
    spend,
    reviewTime: { medianMs: median(waits.map((w) => w.ms)), waits: waits.length, plans: count('plan'), tests: count('tests'), prs: count('pr') },
    daily,
  };
}
