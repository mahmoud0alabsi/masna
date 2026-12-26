// The plans a task had before the one it has now. The task itself keeps only its newest plan, and
// the ledger only a hash, so when a plan is replaced the pipeline keeps the old text here, beside
// the task, for the dashboard's Plan and request tab. Plans replaced before this existed are gone.

import type { LedgerEvent } from '../ledger.ts';

export interface EarlierPlan {
  markdown: string;
  /** With `markdown`: the text was longer than is kept, and this is its beginning. */
  cut?: true;
  files: string[];
  planHash: string | null;
  /** When it was written; null when the ledger no longer says. */
  writtenAt: string | null;
  replacedAt: string;
  /** asked: a person asked for changes. request: the task's text changed. again: it was planned again, as after a Retry. */
  why: 'asked' | 'request' | 'again';
  /** With asked: what the person wrote. */
  note?: string;
}

export const earlierPlansKey = (taskId: number): string => `earlier_plans:${taskId}`;

/** Plans kept per task; past this the oldest go. */
export const MAX_EARLIER_PLANS = 5;
/** The most of one plan's text that is kept. Plans are a few thousand characters; this is a guard. */
export const MAX_PLAN_TEXT = 40_000;
const MAX_FILES = 300;
const MAX_NOTE = 4000;

/** The list with one more plan, newest first, inside the caps. */
export function addEarlierPlan(list: EarlierPlan[], plan: Omit<EarlierPlan, 'cut'>): EarlierPlan[] {
  const long = plan.markdown.length > MAX_PLAN_TEXT;
  const entry: EarlierPlan = {
    ...plan,
    markdown: plan.markdown.slice(0, MAX_PLAN_TEXT),
    ...(long ? { cut: true as const } : {}),
    files: plan.files.slice(0, MAX_FILES),
    ...(plan.note ? { note: plan.note.slice(0, MAX_NOTE) } : {}),
  };
  return [entry, ...list].slice(0, MAX_EARLIER_PLANS);
}

/** The newest round of the person's plan notes (actions.ts keeps every round, oldest first). */
export function lastNote(reviseNotes: string | null): string | undefined {
  const last = (reviseNotes ?? '').split('\n\n---\n\n').pop()?.trim();
  return last || undefined;
}

/**
 * Why the plan before the newest was replaced and when it was written, read from the task's events
 * (newest first, the new plan's own `task.planned` among them).
 */
export function replacedWhy(events: Pick<LedgerEvent, 'type' | 'ts'>[]): { why: EarlierPlan['why']; writtenAt: string | null } {
  const planned = events.map((e, i) => (e.type === 'task.planned' ? i : -1)).filter((i) => i >= 0);
  const between = planned.length ? events.slice(planned[0] + 1, planned[1] ?? events.length) : events;
  // The newest reason counts: a person asking for changes after an edit is what this plan answers.
  const reason = between.find((e) => e.type === 'task.revise_requested' || e.type === 'task.plan_stale');
  return {
    why: reason?.type === 'task.revise_requested' ? 'asked' : reason?.type === 'task.plan_stale' ? 'request' : 'again',
    writtenAt: planned.length > 1 ? events[planned[1]].ts : null,
  };
}

export function parseEarlierPlans(saved: string | null): EarlierPlan[] {
  return saved ? (JSON.parse(saved) as EarlierPlan[]) : [];
}
