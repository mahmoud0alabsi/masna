// Which buttons a task shows. The server enforces the same rules; this only hides what would be refused.

import type { SessionView, Task } from '@api/types.ts';

export type TaskAction = 'approve' | 'revise' | 'retry' | 'cancel';

export function taskActions(t: Pick<Task, 'state'>, can: SessionView['can']): TaskAction[] {
  if (!can.tasks || t.state === 'done' || t.state === 'cancelled') return [];
  const out: TaskAction[] = [];
  if (t.state === 'plan_review' && can.approve) out.push('approve', 'revise');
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

/** The plan starts open when a person has to read it to approve. */
export function planStartsOpen(state: Task['state']): boolean {
  return state === 'plan_review';
}

export const ACTION_LABELS: Record<TaskAction, string> = { approve: 'Approve plan', revise: 'Ask for changes', retry: 'Retry', cancel: 'Cancel task' };
