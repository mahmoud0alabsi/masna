// Where a task is in the factory's eight stages, how its timeline groups, what to call its outcome,
// and which list filter it falls under. Pure, so every rule is unit-tested.

import type { HistoryStep, StageId, Task, TaskRow, TaskState, WatchStatus } from '@api/types.ts';
import type { Tone } from './projects.ts';

export type StageState = 'done' | 'now' | 'needs' | 'stuck' | 'skipped' | 'todo';
export interface Stage {
  id: StageId;
  title: string;
  state: StageState;
  fact: string;
}
export type StageInput = Pick<Task, 'state' | 'resumeState' | 'fixRounds' | 'fixGrant' | 'prNumber' | 'linearKey' | 'approvedBy'> & {
  mergedBy?: 'factory' | 'person';
  watch?: { status: WatchStatus } | null;
  history?: HistoryStep[];
};

const ORDER: StageId[] = ['request', 'plan', 'approve', 'build', 'review', 'pr', 'merge', 'watch'];
export const STAGE_TITLES: Record<StageId, string> = {
  request: 'Request', plan: 'Plan', approve: 'Approve', build: 'Build', review: 'Review', pr: 'PR', merge: 'Merge', watch: 'Watch',
};

/** The stage a live (or resumable) state sits on. */
const AT: Partial<Record<TaskState, StageId>> = {
  new: 'request', planning: 'plan', plan_review: 'approve', approved: 'build', building: 'build', reviewing: 'review', fixing: 'review', pr_open: 'pr',
};
const RESUME_AT: Partial<Record<TaskState, StageId>> = { ...AT, new: 'plan' };

const WATCH: Record<WatchStatus, [StageState, string]> = {
  watching: ['now', 'watching'], rerun_requested: ['now', 'rerunning'], clean: ['done', 'clear'], skipped: ['skipped', ''],
  unconfirmed: ['needs', 'check'], reverting: ['stuck', 'reverting'], revert_open: ['stuck', 'revert open'], reverted: ['stuck', 'reverted'],
  reported: ['stuck', 'reported'],
};

function factOf(id: StageId, t: StageInput, state: StageState): string {
  if (state === 'stuck') return 'stuck';
  switch (id) {
    case 'request':
      return t.linearKey ?? 'dashboard';
    case 'approve':
      return state === 'needs' ? 'you' : state === 'done' && t.approvedBy ? t.approvedBy.split('@')[0] : '';
    case 'review':
      return t.state === 'fixing' ? `fix ${t.fixRounds + 1}/${t.fixGrant}` : '';
    case 'pr':
      return t.prNumber ? `#${t.prNumber}` : '';
    case 'merge':
      return state === 'done' ? (t.mergedBy === 'factory' ? 'factory' : t.mergedBy === 'person' ? 'you' : '') : '';
    default:
      return '';
  }
}

/** The eight stages for a task, in order. */
export function stagesFor(t: StageInput): Stage[] {
  const make = (states: StageState[]) =>
    ORDER.map((id, i) => ({ id, title: STAGE_TITLES[id], state: states[i], fact: id === 'watch' && t.watch ? WATCH[t.watch.status][1] : factOf(id, t, states[i]) }));
  const upTo = (at: StageId, here: StageState) => ORDER.map((id, i): StageState => (i < ORDER.indexOf(at) ? 'done' : id === at ? here : 'todo'));

  const live = AT[t.state];
  if (live) return make(upTo(live, t.state === 'plan_review' ? 'needs' : 'now'));

  if (t.state === 'stuck') {
    const at = (t.resumeState && RESUME_AT[t.resumeState]) || t.history?.[0]?.stage || 'plan';
    return make(upTo(at === 'request' ? 'plan' : at, 'stuck'));
  }

  if (t.state === 'done' && t.prNumber && t.mergedBy) {
    const states = ORDER.map((): StageState => 'done');
    states[7] = t.watch ? WATCH[t.watch.status][0] : 'skipped';
    return make(states);
  }

  // Finished without a merge: a stage counts as done when the timeline shows it finished there.
  const reached = new Set((t.history ?? []).filter((s) => s.kind === 'done').map((s) => s.stage));
  const noHistory = !t.history;
  return make(
    ORDER.map((id, i): StageState => {
      if (id === 'request') return 'done';
      if (t.state === 'done' && id === 'pr') return t.prNumber ? 'done' : 'skipped';
      if (t.state === 'done' && i > ORDER.indexOf('pr')) return 'skipped';
      if (noHistory) return t.state === 'done' ? 'done' : 'skipped';
      return reached.has(id) ? 'done' : 'skipped';
    }),
  );
}

export const STATE_WORDS: Record<StageState, string> = { done: 'done', now: 'now', needs: 'needs you', stuck: 'stuck', skipped: 'skipped', todo: 'not yet' };

/** The line under a stage's title: its fact, or its state in words, so colour is never the only signal. */
export function stageLabel(s: Stage): string {
  return s.fact || STATE_WORDS[s.state];
}

export function stageTone(s: StageState): Tone {
  return s === 'now' ? 'working' : s === 'skipped' || s === 'todo' ? 'idle' : s;
}

/** Neighbouring steps of one stage, under that stage's title; time order is kept. */
export function groupHistory(h: HistoryStep[]): { stage: StageId; title: string; steps: HistoryStep[] }[] {
  const out: { stage: StageId; title: string; steps: HistoryStep[] }[] = [];
  for (const s of h) {
    const last = out[out.length - 1];
    if (last && last.stage === s.stage) last.steps.push(s);
    else out.push({ stage: s.stage, title: STAGE_TITLES[s.stage], steps: [s] });
  }
  return out;
}

const NOW_TEXT: Partial<Record<TaskState, string>> = {
  new: 'Waiting to start', planning: 'Planning', plan_review: 'Waiting for approval', approved: 'Approved', building: 'Building',
  reviewing: 'Reviewing', fixing: 'Fixing', pr_open: 'PR open', cancelled: 'Cancelled',
};

/** How the task ended, or where it is now, in a few words. */
export function taskOutcome(t: Pick<TaskRow, 'state' | 'prNumber' | 'mergedBy' | 'stuckReason'>): string {
  if (t.state === 'done') return t.mergedBy === 'factory' ? 'Merged by factory' : t.mergedBy === 'person' ? 'Merged by you' : 'Marked done';
  if (t.state === 'stuck') return `Stuck: ${t.stuckReason ?? 'unknown reason'}`;
  return NOW_TEXT[t.state] ?? t.state;
}

export type TaskFilter = 'needs' | 'running' | 'stuck' | 'done' | 'cancelled' | 'all' | 'default';
const RUNNING: TaskState[] = ['new', 'planning', 'approved', 'building', 'reviewing', 'fixing', 'pr_open'];
const WEEK_MS = 7 * 86_400_000;

export function matchesFilter(t: Pick<TaskRow, 'state' | 'updatedAt'>, f: TaskFilter, nowMs: number): boolean {
  switch (f) {
    case 'needs':
      return t.state === 'plan_review';
    case 'running':
      return RUNNING.includes(t.state);
    case 'stuck':
    case 'done':
    case 'cancelled':
      return t.state === f;
    case 'all':
      return true;
    default:
      return !((t.state === 'done' || t.state === 'cancelled') && nowMs - Date.parse(t.updatedAt) > WEEK_MS);
  }
}

/**
 * How long the task spent in each stage it has reached, from the timeline: a stage runs from its
 * first event until a later stage starts, the current stage runs until now, and a finished stage
 * with nothing after it ends at its own last event. Stages with no events, or no time, are left out.
 */
export function stageTimes(stages: Stage[], history: HistoryStep[] | undefined, nowMs: number): Partial<Record<StageId, number>> {
  const first = new Map<StageId, number>();
  const last = new Map<StageId, number>();
  for (const h of history ?? []) {
    const at = Date.parse(h.at);
    if (!Number.isFinite(at)) continue;
    if (!first.has(h.stage) || at < first.get(h.stage)!) first.set(h.stage, at);
    if (!last.has(h.stage) || at > last.get(h.stage)!) last.set(h.stage, at);
  }
  const out: Partial<Record<StageId, number>> = {};
  stages.forEach((s, i) => {
    const start = first.get(s.id);
    if (start === undefined || s.state === 'todo' || s.state === 'skipped') return;
    const later = stages.slice(i + 1).map((x) => first.get(x.id)).filter((x): x is number => x !== undefined && x >= start);
    const current = s.state === 'now' || s.state === 'needs' || s.state === 'stuck';
    const end = later.length ? Math.min(...later) : current ? nowMs : last.get(s.id)!;
    if (end - start >= 1000) out[s.id] = end - start;
  });
  return out;
}
