// Which buttons a task shows. The server enforces the same rules; this only hides what would be refused.

import type { PipelineStage, PipelineStageId, SessionView, Task, TaskRow } from '@api/types.ts';
import { durationText, usd } from './format.ts';
import { stagesFor, type StageInput } from './pipeline.ts';

export type TaskAction = 'approve' | 'revise' | 'retry' | 'accept' | 'pause' | 'resume' | 'back-to-plan' | 'cancel' | 'tests-approve' | 'tests-revise';

/** States an agent works in, or is about to: the ones that can be paused. */
const AT_WORK = new Set(['new', 'planning', 'approved', 'building', 'reviewing', 'fixing']);

/** States past the plan, where what was built can be dropped. */
const BUILT = new Set(['approved', 'building', 'test_review', 'reviewing', 'fixing', 'stuck']);

export function taskActions(t: Pick<Task, 'state'> & { held?: unknown } & Partial<Pick<Task, 'plan' | 'prNumber' | 'source'>>, can: SessionView['can']): TaskAction[] {
  if (!can.tasks || t.state === 'done' || t.state === 'cancelled') return [];
  const out: TaskAction[] = [];
  if (t.state === 'plan_review' && can.approve) out.push('approve', 'revise');
  if (t.state === 'test_review' && can.approve) out.push('tests-approve', 'tests-revise');
  if (t.state === 'stuck') out.push('retry', 'accept');
  if (t.held) out.push('resume');
  else if (AT_WORK.has(t.state)) out.push('pause');
  if (BUILT.has(t.state) && t.plan && !t.prNumber && t.source !== 'pr') out.push('back-to-plan');
  out.push('cancel');
  return out;
}

/** Who may approve a plan, in a sentence every viewer sees. */
export function whoMayApprove(need: string[] | null | { error: string }): string {
  if (need === null) return 'Anyone may approve: no approval rule in the policy matches these files.';
  if (Array.isArray(need)) return `Needs approval from: ${need.join(', ')}.`;
  return `Could not read the policy, so nobody can approve yet: ${need.error.replace(/:\s*\{.*$/s, '').slice(0, 200)}`;
}

/** The task page's tabs, in order. "Now" is there only while an agent or a check is at work. */
export const TASK_TABS = ['now', 'review', 'changes', 'proof', 'timeline', 'plan'] as const;
export type TaskTab = (typeof TASK_TABS)[number];
export const TASK_TAB_LABELS: Record<TaskTab, string> = { now: 'Now', review: 'Review', changes: 'Changes', proof: 'Proof', timeline: 'Timeline', plan: 'Plan and request' };

/** Names the tabs had before, and the anchors links point at, each with the tab it lives on now. */
const TAB_ALIASES: Record<string, TaskTab> = {
  findings: 'review',
  // How the gate decided is folded under the Review tab's top box.
  gate: 'review',
  tests: 'proof',
  checks: 'proof',
  'tests-first': 'proof',
  screens: 'proof',
  checklist: 'proof',
  files: 'changes',
  runs: 'timeline',
  // The pull request's own facts close the Timeline of a task that asks nothing of the person.
  'pull-request': 'timeline',
  request: 'plan',
  live: 'now',
};

/** The tab a `?tab=` value or a `#hash` names, old names included; null when it names none. */
export function taskTabFrom(name: string | null | undefined): TaskTab | null {
  const key = (name ?? '').replace(/^#/, '').toLowerCase();
  if ((TASK_TABS as readonly string[]).includes(key)) return key as TaskTab;
  return TAB_ALIASES[key] ?? null;
}

/**
 * Opens the tab that holds the part named by the address's `#hash` and returns that name. The hash is
 * then dropped: a link to the same part changes nothing while the address still says it.
 */
export function followAnchor(
  w: { location: { pathname: string; search: string; hash: string }; history: { state: unknown; replaceState(state: unknown, unused: string, url: string): void } },
  setTab: (tab: TaskTab) => void,
): string | null {
  const anchor = w.location.hash.slice(1);
  const to = taskTabFrom(anchor);
  if (!to) return null;
  setTab(to);
  // Read after setTab, which writes the tab into the address.
  w.history.replaceState(w.history.state, '', `${w.location.pathname}${w.location.search}`);
  return anchor;
}

/**
 * Which tabs a task has: Now while something runs, Review once there is something to review (or
 * the task is stuck, and Review says why), Changes once there is a PR, Proof once there is
 * evidence to show (a test run, checks on GitHub, tests written first, pictures, the plan's steps).
 */
export function taskTabs(has: { review: boolean; changes: boolean; proof?: boolean; now?: boolean }): TaskTab[] {
  const shown: Partial<Record<TaskTab, boolean>> = { now: Boolean(has.now), review: has.review, changes: has.changes, proof: Boolean(has.proof) };
  return TASK_TABS.filter((k) => shown[k] ?? true);
}

/**
 * The tab a task opens on, which is also where the page says why it needs you: Now while an agent
 * is at work, the plan when a person has to read it to approve, Review when the tests or the pull
 * request wait for their review or the task is stuck, else the timeline.
 */
export function defaultTaskTab(state: Task['state'], waiting?: string | null, running = false): TaskTab {
  if (state === 'plan_review') return 'plan';
  if (state === 'test_review' || state === 'stuck') return 'review';
  if (running && state !== 'done' && state !== 'cancelled') return 'now';
  if (state === 'pr_open' && (waiting === 'needs_you' || waiting === 'ci_failing')) return 'review';
  return 'timeline';
}

export const ACTION_LABELS: Record<TaskAction, string> = { approve: 'Approve the plan', revise: 'Ask for changes', retry: 'Retry', accept: 'Accept and finish', 'back-to-plan': 'Back to plan', pause: 'Pause', resume: 'Resume', cancel: 'Cancel task', 'tests-approve': 'Approve tests', 'tests-revise': 'Ask for other tests' };

/** The same buttons while their request is on its way. */
export const ACTION_BUSY: Record<TaskAction, string> = { approve: 'Approving plan…', revise: 'Sending back…', retry: 'Retrying…', accept: 'Finishing…', 'back-to-plan': 'Going back…', pause: 'Pausing…', resume: 'Resuming…', cancel: 'Cancelling…', 'tests-approve': 'Approving tests…', 'tests-revise': 'Sending back…' };

/** What of a task a press changes: the button stays busy until this differs from what it was pressed on. */
export function actionMark(t: Pick<TaskRow, 'state' | 'updatedAt' | 'planHash' | 'held'>): string {
  return [t.state, t.updatedAt, t.planHash, t.held ? 'held' : ''].join('|');
}

/** Whose turn it is, which is also the colour: you, an agent, Masna's own rules, finished, broken, or nobody. */
export type Actor = 'you' | 'agent' | 'masna' | 'ok' | 'bad' | 'off';

/** The groups of the Tasks table, in order. */
export type TaskGroup = 'needs' | 'working' | 'done' | 'cancelled';
export const TASK_GROUPS: TaskGroup[] = ['needs', 'working', 'done', 'cancelled'];

type ListTask = Pick<TaskRow, 'state' | 'prNumber' | 'held'>;
/** What the list of pull requests says about a task's pull request, when that list is loaded. */
export type ListPr = { decision: { verdict: string; finalTier?: string }; mergesAlone?: boolean; approved?: boolean };

/**
 * Which group a task belongs to. A task needs you when its plan or its tests wait for approval,
 * when it is stuck, or when its pull request is one the engine marked as waiting for a person
 * (`waitingPrs`, read from the same items the count of what needs you is made of). The last case
 * is why the Tasks filter once said 0 while the header said 1: it only looked at the plan.
 */
export function taskGroup(t: ListTask, waitingPrs: ReadonlySet<number>): TaskGroup {
  if (t.state === 'done') return 'done';
  if (t.state === 'cancelled') return 'cancelled';
  if (t.held || t.state === 'plan_review' || t.state === 'test_review' || t.state === 'stuck') return 'needs';
  return t.prNumber && waitingPrs.has(t.prNumber) ? 'needs' : 'working';
}

export type TaskFilter = 'needs' | 'running' | 'stuck' | 'done' | 'cancelled' | 'all' | 'default';
const WEEK_MS = 7 * 86_400_000;

/** Whether a finished task still counts as recent: the default list and the Inbox show a week of them. */
export function withinWeek(iso: string, nowMs: number): boolean {
  return nowMs - Date.parse(iso) <= WEEK_MS;
}

/** Which tasks a filter shows. With no filter chosen, finished tasks older than a week are left out. */
export function matchesFilter(t: Pick<TaskRow, 'state' | 'prNumber' | 'updatedAt'>, f: TaskFilter, nowMs: number, waitingPrs: ReadonlySet<number> = new Set()): boolean {
  const g = taskGroup(t, waitingPrs);
  switch (f) {
    case 'needs':
      return g === 'needs';
    case 'running':
      return g === 'working';
    case 'stuck':
      return t.state === 'stuck';
    case 'done':
    case 'cancelled':
      return g === f;
    case 'all':
      return true;
    default:
      return !((g === 'done' || g === 'cancelled') && !withinWeek(t.updatedAt, nowMs));
  }
}

/** The three views of the Tasks table. */
export type TaskView = 'open' | 'done' | 'all';
export const TASK_VIEWS: TaskView[] = ['open', 'done', 'all'];

/** The view a `?filter=` value names. The finer filters the page once had land in the view that holds their tasks. */
export function taskViewFrom(value: string | null | undefined): TaskView {
  if (value === 'done' || value === 'cancelled') return 'done';
  return value === 'all' ? 'all' : 'open';
}

/**
 * Which tasks a view lists. Open is what is on its way (waiting for you, stuck, or with the agents)
 * plus what finished in the last week, so a merge does not vanish the moment it lands. Done is
 * everything finished or cancelled, however old.
 */
export function inTaskView(t: Pick<TaskRow, 'state' | 'prNumber' | 'updatedAt'>, view: TaskView, nowMs: number, waitingPrs: ReadonlySet<number> = new Set()): boolean {
  if (view === 'all') return true;
  if (view === 'done') return t.state === 'done' || t.state === 'cancelled';
  return matchesFilter(t, 'default', nowMs, waitingPrs);
}

/** The number on a view's pill: tasks still open, or tasks done (cancelled ones are listed under Done but not counted as done). */
export function taskViewCount(tasks: Pick<TaskRow, 'state'>[], view: Exclude<TaskView, 'all'>): number {
  return tasks.filter((t) => (view === 'done' ? t.state === 'done' : t.state !== 'done' && t.state !== 'cancelled')).length;
}

/** Which step of its workflow a task is on, counted from 1: "step 4 of 9". Null once it is finished. */
export function stepProgress(t: StageInput): { n: number; of: number; title: string } | null {
  if (t.state === 'done' || t.state === 'cancelled') return null;
  const stages = stagesFor(t);
  const at = stages.findIndex((s) => s.state === 'now' || s.state === 'needs' || s.state === 'stuck');
  return at < 0 ? null : { n: at + 1, of: stages.length, title: stages[at].title };
}

/**
 * The sentence beside the filters: how many tasks are done, and what one took on average.
 * Agent time and cost are averaged over the done tasks that recorded them; a part nobody recorded
 * is left out, and with no done task there is no sentence.
 */
export function doneSummary(tasks: Pick<TaskRow, 'state' | 'agentMs' | 'costUsd'>[]): string | null {
  const done = tasks.filter((t) => t.state === 'done');
  if (!done.length) return null;
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const times = done.map((t) => t.agentMs).filter((x): x is number => typeof x === 'number');
  const costs = done.map((t) => t.costUsd).filter((x): x is number => typeof x === 'number');
  const parts = [...(times.length ? [`${durationText(mean(times))} of agent time`] : []), ...(costs.length ? [usd(mean(costs))] : [])];
  const n = `${done.length} done task${done.length === 1 ? '' : 's'}`;
  return parts.length ? `${n} took ${parts.join(' and ')} on average` : n;
}

/** Whether a task matches what was typed in the search box: its number, title, outside key or pull request. */
export function matchesSearch(t: Pick<TaskRow, 'id' | 'num' | 'title' | 'linearKey' | 'prNumber'>, query: string): boolean {
  const q = query.trim().toLowerCase().replace(/^#/, '');
  if (!q) return true;
  return [String(t.num ?? t.id), t.title, t.linearKey ?? '', t.prNumber ? `pr ${t.prNumber}` : '', t.prNumber ? String(t.prNumber) : ''].some((v) => v.toLowerCase().includes(q));
}

const WORKING_WORDS: Partial<Record<Task['state'], string>> = {
  new: 'Waiting to start', planning: 'Planning', approved: 'Approved, starting', building: 'Building', reviewing: 'Reviewing', fixing: 'Fixing',
};

/**
 * The "Where it is" cell: a few words in the colour of whoever acts, then a quiet detail.
 * `pr` is the task's pull request as the pull request list has it, when that has loaded.
 */
export function whereItIs(
  t: Pick<TaskRow, 'state' | 'prNumber' | 'mergedBy' | 'stuckReason' | 'held'>,
  waitingPrs: ReadonlySet<number>,
  pr?: ListPr | null,
): { label: string; actor: Actor; detail: string } {
  const prText = t.prNumber ? `PR #${t.prNumber}` : '';
  if (t.held) return { label: 'Paused', actor: 'you', detail: t.held.reason === 'cost limit' ? 'cost limit reached' : prText };
  switch (t.state) {
    case 'plan_review':
      return { label: 'Your approval', actor: 'you', detail: 'plan' };
    case 'test_review':
      return { label: 'Your approval', actor: 'you', detail: 'tests' };
    case 'stuck':
      return { label: 'Stuck', actor: 'bad', detail: t.stuckReason ?? '' };
    case 'done':
      if (t.mergedBy === 'factory') return { label: 'Merged by your rules', actor: 'masna', detail: prText };
      return t.mergedBy === 'person' ? { label: 'Merged by you', actor: 'ok', detail: prText } : { label: 'Marked done', actor: 'ok', detail: prText };
    case 'cancelled':
      return { label: 'Cancelled', actor: 'off', detail: prText };
    case 'pr_open': {
      const v = pr?.decision.verdict;
      if (pr?.approved) return { label: 'Merging…', actor: 'masna', detail: prText };
      if (t.prNumber && waitingPrs.has(t.prNumber)) return v === 'blocked' ? { label: 'CI is failing', actor: 'bad', detail: prText } : { label: 'Your review', actor: 'you', detail: prText };
      if (v === 'would_auto_merge' && pr?.mergesAlone) return { label: 'Merging by your rules', actor: 'masna', detail: prText };
      if (v === 'pending') return { label: 'Waiting for CI', actor: 'masna', detail: prText };
      return { label: 'Pull request open', actor: 'masna', detail: prText };
    }
    default:
      return { label: WORKING_WORDS[t.state] ?? t.state, actor: 'agent', detail: '' };
  }
}

/** Left out of the chips: the start, the watch after, your own PRs, and the steps that only run inside another. */
const NOT_CHIPS = new Set<PipelineStageId>(['request', 'watch', 'own-pr-review', 'tests', 'visual', 'fix', 'conflicts']);

/** The steps a new task will go through in this project, for the New task dialog. */
export function workflowChips(stages: PipelineStage[], testFirst = '', planMode = ''): { id: PipelineStageId; label: string; actor: PipelineStage['actor'] }[] {
  // A task's own "Test first" and "Plan" choices add or drop steps, whatever the project runs.
  const writes = testFirst === 'separate' || testFirst === 'hidden';
  const builds = stages.some((s) => s.id === 'build' && s.on);
  const on = (s: PipelineStage) => {
    if (s.id === 'write-tests' && testFirst) return writes;
    // The task's own plan is read, not written, and usually needs no approval.
    if (s.id === 'plan' && planMode) return builds && planMode !== 'off';
    if (s.id === 'approve' && planMode) return builds && planMode === 'write';
    return s.on;
  };
  const label = (s: PipelineStage) => (s.id === 'approve' ? 'You approve' : s.id === 'plan' && planMode === 'task' ? 'Your task is the plan' : s.title);
  return stages
    .filter((s) => on(s) && !NOT_CHIPS.has(s.id))
    .map((s) => ({ id: s.id, label: label(s), actor: s.actor }));
}
