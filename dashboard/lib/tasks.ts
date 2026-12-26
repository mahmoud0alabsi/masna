// Which buttons a task shows. The server enforces the same rules; this only hides what would be refused.

import type { PipelineStage, PipelineStageId, SessionView, Task, TaskRow } from '@api/types.ts';

export type TaskAction = 'approve' | 'revise' | 'retry' | 'cancel' | 'tests-approve' | 'tests-revise';

export function taskActions(t: Pick<Task, 'state'>, can: SessionView['can']): TaskAction[] {
  if (!can.tasks || t.state === 'done' || t.state === 'cancelled') return [];
  const out: TaskAction[] = [];
  if (t.state === 'plan_review' && can.approve) out.push('approve', 'revise');
  if (t.state === 'test_review' && can.approve) out.push('tests-approve', 'tests-revise');
  if (t.state === 'stuck') out.push('retry');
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
export const TASK_TABS = ['now', 'review', 'changes', 'timeline', 'plan'] as const;
export type TaskTab = (typeof TASK_TABS)[number];
export const TASK_TAB_LABELS: Record<TaskTab, string> = { now: 'Now', review: 'Review', changes: 'Changes', timeline: 'Timeline', plan: 'Plan and request' };

/** Names the tabs had before, and the anchors links point at, each with the tab it lives on now. */
const TAB_ALIASES: Record<string, TaskTab> = { proof: 'review', findings: 'review', tests: 'review', files: 'changes', runs: 'timeline', request: 'plan', live: 'now' };

/** The tab a `?tab=` value or a `#hash` names, old names included; null when it names none. */
export function taskTabFrom(name: string | null | undefined): TaskTab | null {
  const key = (name ?? '').replace(/^#/, '').toLowerCase();
  if ((TASK_TABS as readonly string[]).includes(key)) return key as TaskTab;
  return TAB_ALIASES[key] ?? null;
}

/**
 * Which tabs a task has: Now while something runs, Review once there is something to review (or
 * the task is stuck, and Review says why), Changes once there is a PR.
 */
export function taskTabs(has: { review: boolean; changes: boolean; now?: boolean }): TaskTab[] {
  return TASK_TABS.filter((k) => (k === 'now' ? Boolean(has.now) : k === 'review' ? has.review : k === 'changes' ? has.changes : true));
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

export const ACTION_LABELS: Record<TaskAction, string> = { approve: 'Approve the plan', revise: 'Ask for changes', retry: 'Retry', cancel: 'Cancel task', 'tests-approve': 'Approve tests', 'tests-revise': 'Ask for other tests' };

/** Whose turn it is, which is also the colour: you, an agent, Masna's own rules, finished, broken, or nobody. */
export type Actor = 'you' | 'agent' | 'masna' | 'ok' | 'bad' | 'off';

/** The groups of the Tasks table, in order. */
export type TaskGroup = 'needs' | 'working' | 'done' | 'cancelled';
export const TASK_GROUPS: TaskGroup[] = ['needs', 'working', 'done', 'cancelled'];

type ListTask = Pick<TaskRow, 'state' | 'prNumber'>;
/** What the list of pull requests says about a task's pull request, when that list is loaded. */
export type ListPr = { decision: { verdict: string; finalTier?: string }; mergesAlone?: boolean };

/**
 * Which group a task belongs to. A task needs you when its plan or its tests wait for approval,
 * when it is stuck, or when its pull request is one the engine marked as waiting for a person
 * (`waitingPrs`, read from the same items the count of what needs you is made of). The last case
 * is why the Tasks filter once said 0 while the header said 1: it only looked at the plan.
 */
export function taskGroup(t: ListTask, waitingPrs: ReadonlySet<number>): TaskGroup {
  if (t.state === 'done') return 'done';
  if (t.state === 'cancelled') return 'cancelled';
  if (t.state === 'plan_review' || t.state === 'test_review' || t.state === 'stuck') return 'needs';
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

/** Whether a task matches what was typed in the search box: its number, title, outside key or pull request. */
export function matchesSearch(t: Pick<TaskRow, 'id' | 'title' | 'linearKey' | 'prNumber'>, query: string): boolean {
  const q = query.trim().toLowerCase().replace(/^#/, '');
  if (!q) return true;
  return [String(t.id), t.title, t.linearKey ?? '', t.prNumber ? `pr ${t.prNumber}` : '', t.prNumber ? String(t.prNumber) : ''].some((v) => v.toLowerCase().includes(q));
}

const WORKING_WORDS: Partial<Record<Task['state'], string>> = {
  new: 'Waiting to start', planning: 'Planning', approved: 'Approved, starting', building: 'Building', reviewing: 'Reviewing', fixing: 'Fixing',
};

/**
 * The "Where it is" cell: a few words in the colour of whoever acts, then a quiet detail.
 * `pr` is the task's pull request as the pull request list has it, when that has loaded.
 */
export function whereItIs(
  t: Pick<TaskRow, 'state' | 'prNumber' | 'mergedBy' | 'stuckReason'>,
  waitingPrs: ReadonlySet<number>,
  pr?: ListPr | null,
): { label: string; actor: Actor; detail: string } {
  const prText = t.prNumber ? `PR #${t.prNumber}` : '';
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
export function workflowChips(stages: PipelineStage[], testFirst = ''): { id: PipelineStageId; label: string; actor: PipelineStage['actor'] }[] {
  // A task's own "Test first" choice adds or drops the test writer, whatever the project runs.
  const writes = testFirst === 'separate' || testFirst === 'hidden';
  const on = (s: PipelineStage) => (s.id === 'write-tests' && testFirst ? writes : s.on);
  return stages
    .filter((s) => on(s) && !NOT_CHIPS.has(s.id))
    .map((s) => ({ id: s.id, label: s.id === 'approve' ? 'You approve' : s.title, actor: s.actor }));
}
