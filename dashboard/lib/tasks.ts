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

/** The task page's tabs, in order. */
export const TASK_TABS = ['review', 'changes', 'timeline', 'plan'] as const;
export type TaskTab = (typeof TASK_TABS)[number];
export const TASK_TAB_LABELS: Record<TaskTab, string> = { review: 'Review', changes: 'Changes', timeline: 'Timeline', plan: 'Plan and request' };

/** Names the tabs had before, and the anchors links point at, each with the tab it lives on now. */
const TAB_ALIASES: Record<string, TaskTab> = { proof: 'review', findings: 'review', tests: 'review', files: 'changes', runs: 'timeline', request: 'plan' };

/** The tab a `?tab=` value or a `#hash` names, old names included; null when it names none. */
export function taskTabFrom(name: string | null | undefined): TaskTab | null {
  const key = (name ?? '').replace(/^#/, '').toLowerCase();
  if ((TASK_TABS as readonly string[]).includes(key)) return key as TaskTab;
  return TAB_ALIASES[key] ?? null;
}

/** Which tabs a task has: Review once there is something to review, Changes once there is a PR. */
export function taskTabs(has: { review: boolean; changes: boolean }): TaskTab[] {
  return TASK_TABS.filter((k) => (k === 'review' ? has.review : k === 'changes' ? has.changes : true));
}

/**
 * The tab a task opens on: the plan when a person has to read it to approve, Review when the tests
 * or the pull request wait for their review, else the timeline.
 */
export function defaultTaskTab(state: Task['state'], waiting?: string | null): TaskTab {
  if (state === 'plan_review') return 'plan';
  if (state === 'test_review' || (state === 'pr_open' && waiting === 'needs_you')) return 'review';
  return 'timeline';
}

export const ACTION_LABELS: Record<TaskAction, string> = { approve: 'Approve plan', revise: 'Ask for changes', retry: 'Retry', cancel: 'Cancel task', 'tests-approve': 'Approve tests', 'tests-revise': 'Ask for other tests' };

const RUNNING = new Set<Task['state']>(['new', 'planning', 'approved', 'building', 'reviewing', 'fixing', 'pr_open']);

/** The one thing to do next with a task, for its row in the list. */
export function nextStep(t: Pick<TaskRow, 'id' | 'project' | 'state' | 'prNumber'>): { label: string; href: string; tone: 'needs' | 'stuck' | 'plain' | 'link' } | null {
  const base = `/p/${encodeURIComponent(t.project)}`;
  const page = `${base}/tasks/${t.id}`;
  if (t.state === 'plan_review') return { label: 'Review plan', href: `${page}?tab=plan`, tone: 'needs' };
  if (t.state === 'test_review') return { label: 'Check tests', href: page, tone: 'needs' };
  if (t.state === 'stuck') return { label: 'See why', href: page, tone: 'stuck' };
  if (RUNNING.has(t.state)) return { label: 'Watch', href: page, tone: 'plain' };
  if (t.state === 'done' && t.prNumber) return { label: `PR #${t.prNumber}`, href: `${base}/prs/${t.prNumber}`, tone: 'link' };
  return null;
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
