// Where a task is in its workflow's stages, how its timeline groups, what to call its outcome,
// and which list filter it falls under. Pure, so every rule is unit-tested.

import type { HistoryStep, StageId, Task, TaskRow, TaskState, TaskWorkflowView, WatchStatus } from '@api/types.ts';
import type { Tone } from './projects.ts';

export type StageState = 'done' | 'now' | 'needs' | 'stuck' | 'skipped' | 'todo';
export interface Stage {
  id: StageId;
  title: string;
  state: StageState;
  fact: string;
}
export type StageInput = Partial<Pick<Task, 'source'>> & Pick<Task, 'state' | 'resumeState' | 'fixRounds' | 'fixGrant' | 'prNumber' | 'linearKey' | 'approvedBy'> &
  Partial<Pick<Task, 'approvedVia'>> & {
    mergedBy?: 'factory' | 'person';
    watch?: { status: WatchStatus } | null;
    history?: HistoryStep[];
    /** The workflow the task runs under. Without it the task is drawn as Standard, with no workflow notes. */
    workflow?: Pick<TaskWorkflowView, 'settings'>;
  };
type Settings = TaskWorkflowView['settings'];

export const STAGE_TITLES: Record<StageId, string> = {
  request: 'Request', plan: 'Plan', approve: 'Approve', build: 'Build', 'local-ci': 'Local CI', review: 'Review', challenge: 'Challenge', pr: 'PR',
  'pr-fixes': 'Fix PR comments', 'ci-fixes': 'Fix failing CI', merge: 'Merge', watch: 'Watch',
};

/**
 * The stages a task goes through under its workflow, in order: the same rules as the Pipeline tab's
 * graph, so the two always agree. Review off drops Review; debate adds Challenge after it; fixing PR
 * comments adds Fix PR comments after the PR.
 */
export function stageOrder(s?: Pick<Settings, 'review' | 'fixPrComments' | 'buildTasks'> & Partial<Pick<Settings, 'localCi' | 'ciFixRounds'>>): StageId[] {
  const review = s?.review ?? 'single';
  return [
    'request', 'plan', 'approve', 'build',
    ...(s?.localCi ? (['local-ci'] as const) : []),
    ...(review !== 'off' ? (['review'] as const) : []),
    ...(review === 'debate' ? (['challenge'] as const) : []),
    'pr',
    ...(s?.fixPrComments && (s.buildTasks ?? true) && review !== 'off' ? (['pr-fixes'] as const) : []),
    ...((s?.ciFixRounds ?? 0) > 0 ? (['ci-fixes'] as const) : []),
    'merge', 'watch',
  ];
}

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

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function factOf(id: StageId, t: StageInput, state: StageState): string {
  if (state === 'stuck') return 'stuck';
  const wf = t.workflow?.settings;
  switch (id) {
    case 'request':
      return t.linearKey ?? (t.source === 'github' ? 'board card' : 'dashboard');
    case 'approve':
      if (state === 'needs') return 'you';
      if (state === 'done' && t.approvedVia === 'workflow') return 'low risk, started alone';
      if (state === 'done' && t.approvedBy) return t.approvedBy.split('@')[0];
      return state === 'todo' && wf?.planApproval === 'skip-low-risk' ? 'low risk starts alone' : '';
    case 'review':
      if (t.state === 'fixing' && state === 'now') return `fix ${t.fixRounds + 1}/${t.fixGrant}`;
      return state === 'todo' && wf ? `${wf.fixRounds ? plural(wf.fixRounds, 'fix round') : 'no fixes'}, P${wf.blockAt}+ blocks` : '';
    case 'challenge':
      return state === 'now' || state === 'todo' ? 'argues with the review' : '';
    case 'pr-fixes':
      if (t.state === 'fixing' && state === 'now') return `fix ${t.fixRounds + 1}/${t.fixGrant}`;
      return state === 'todo' ? 'your review comments' : state === 'skipped' ? 'no comments' : '';
    case 'local-ci':
      return state === 'now' ? 'running your CI' : state === 'todo' ? 'your CI, with act' : '';
    case 'ci-fixes':
      if (state === 'now') return 'fixing CI';
      return state === 'todo' && wf ? `up to ${plural(wf.ciFixRounds, 'round')}` : state === 'skipped' ? 'CI passed' : '';
    case 'pr':
      return t.prNumber ? `#${t.prNumber}` : '';
    case 'merge':
      return state === 'done' ? (t.mergedBy === 'factory' ? 'factory' : t.mergedBy === 'person' ? 'you' : '') : '';
    default:
      return '';
  }
}

/** Steps after the PR that only run when something happens: review comments, failing CI. */
const ON_DEMAND: StageId[] = ['pr-fixes', 'ci-fixes'];

/** A stage this workflow does not have (review off) moves to the next one it does. */
function fit(at: StageId, order: StageId[]): StageId {
  if (order.includes(at)) return at;
  const all = stageOrder({ review: 'debate', fixPrComments: true, buildTasks: true, localCi: true, ciFixRounds: 1 });
  return order.find((id) => all.indexOf(id) > all.indexOf(at)) ?? order[order.length - 1];
}

/** A task with a PR that is fixing or reviewing again is in a round of PR comments. */
const prRound = (t: StageInput, state: TaskState | null, order: StageId[]) =>
  Boolean(t.prNumber && (state === 'fixing' || state === 'reviewing') && order.includes('pr-fixes'));

/**
 * The stage a live task sits on. The timeline's step on top says it best (it knows when the challenger
 * runs, or a PR comment round); else the state says.
 */
function liveStage(t: StageInput, live: StageId, order: StageId[]): StageId {
  const top = t.history?.[0];
  if (top && (top.kind === 'now' || top.kind === 'needs') && order.includes(top.stage)) return top.stage;
  return prRound(t, t.state, order) ? 'pr-fixes' : fit(live, order);
}

/** The stages of a task's workflow, in order, each with where the task stands on it. */
export function stagesFor(t: StageInput): Stage[] {
  const order = stageOrder(t.workflow?.settings);
  const make = (states: StageState[]) =>
    order.map((id, i) => ({ id, title: STAGE_TITLES[id], state: states[i], fact: id === 'watch' && t.watch ? WATCH[t.watch.status][1] : factOf(id, t, states[i]) }));
  const upTo = (at: StageId, here: StageState) => order.map((id, i): StageState => (i < order.indexOf(at) ? 'done' : id === at ? here : 'todo'));
  const reached = new Set((t.history ?? []).filter((s) => s.kind === 'done').map((s) => s.stage));

  const live = AT[t.state];
  if (live) {
    const states = upTo(liveStage(t, live, order), t.state === 'plan_review' ? 'needs' : 'now');
    // Fix PR comments and Fix failing CI only run when comments come in or CI fails: a PR that got neither passed them by.
    for (const id of ON_DEMAND) {
      const at = order.indexOf(id);
      if (at >= 0 && states[at] === 'done' && !reached.has(id)) states[at] = 'skipped';
    }
    return make(states);
  }

  if (t.state === 'stuck') {
    const at = prRound(t, t.resumeState, order) ? 'pr-fixes' : (t.resumeState && RESUME_AT[t.resumeState]) || t.history?.[0]?.stage || 'plan';
    return make(upTo(fit(at === 'request' ? 'plan' : at, order), 'stuck'));
  }

  if (t.state === 'done' && t.prNumber && t.mergedBy) {
    const states = order.map((id): StageState => (ON_DEMAND.includes(id) && t.history && !reached.has(id) ? 'skipped' : 'done'));
    states[order.length - 1] = t.watch ? WATCH[t.watch.status][0] : 'skipped';
    return make(states);
  }

  // Finished without a merge: a stage counts as done when the timeline shows it finished there.
  const noHistory = !t.history;
  const prAt = order.indexOf('pr');
  return make(
    order.map((id, i): StageState => {
      if (id === 'request') return 'done';
      if (t.state === 'done' && id === 'pr') return t.prNumber ? 'done' : 'skipped';
      if (t.state === 'done' && i > prAt) return ON_DEMAND.includes(id) && reached.has(id) ? 'done' : 'skipped';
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
