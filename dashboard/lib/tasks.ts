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

export const ACTION_LABELS: Record<TaskAction, string> = { approve: 'Approve plan', revise: 'Ask for changes', retry: 'Retry', cancel: 'Cancel task' };
