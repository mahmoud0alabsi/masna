// Human decisions on a task, shared by the dashboard, the CLI, Linear and the GitHub board so
// each rule is enforced in one place.

import type { Policy } from '../policy.ts';
import { checkApproval, type Actor } from './approvals.ts';
import type { TaskStore } from './store.ts';
import type { Task, TaskState } from './types.ts';

export type ApprovalResult = { ok: true; task: Task } | { ok: false; need: string[]; reason: string };

const STALE = 'the plan changed since you opened it; read the new plan first';

/** Every round of notes is kept, oldest first; past the cap the oldest text goes. */
const addNotes = (before: string | null, notes: string): string =>
  [before, notes.slice(0, 4000)].filter(Boolean).join('\n\n---\n\n').slice(-12_000);

export async function approveTask(store: TaskStore, policy: Policy, task: Task, actor: Actor, via: 'linear' | 'github' | 'dashboard', planHash?: string): Promise<ApprovalResult> {
  if (task.state !== 'plan_review') return { ok: false, need: [], reason: `the task is ${task.state.replace('_', ' ')}, not waiting for approval` };
  if (planHash !== undefined && planHash !== task.planHash) return { ok: false, need: [], reason: STALE };
  const check = checkApproval(policy, task.planFiles, actor);
  if (!check.ok) {
    return {
      ok: false,
      need: check.need,
      reason: check.need.length ? `this plan needs approval from ${check.need.join(' or ')}` : 'the approver could not be identified',
    };
  }
  const t = await store.transition(task.id, ['plan_review'], 'approved', { approvedBy: check.who, approvedVia: via, attempts: 0 }, {
    type: 'task.approved',
    payload: { by: check.who, via, plan_hash: task.planHash },
  });
  return t ? { ok: true, task: t } : { ok: false, need: [], reason: 'the task changed while approving; reload and try again' };
}

export async function reviseTask(store: TaskStore, policy: Policy, task: Task, notes: string, actor: Actor, via: 'linear' | 'github' | 'dashboard', planHash?: string): Promise<ApprovalResult> {
  if (task.state !== 'plan_review') return { ok: false, need: [], reason: `the task is ${task.state.replace('_', ' ')}, not waiting for approval` };
  if (planHash !== undefined && planHash !== task.planHash) return { ok: false, need: [], reason: STALE };
  const check = checkApproval(policy, task.planFiles, actor);
  if (!check.ok) return { ok: false, need: check.need, reason: `only ${check.need.join(' or ') || 'a known approver'} can ask for plan changes` };
  const t = await store.transition(task.id, ['plan_review'], 'planning', { reviseNotes: addNotes(task.reviseNotes, notes), attempts: 0 }, {
    type: 'task.revise_requested',
    payload: { by: check.who, via },
  });
  return t ? { ok: true, task: t } : { ok: false, need: [], reason: 'the task changed; reload and try again' };
}

const OPEN: TaskState[] = ['new', 'planning', 'plan_review', 'approved', 'building', 'test_review', 'reviewing', 'fixing', 'pr_open', 'stuck'];

/** Set when a person cancelled but wants the issue left where it is. */
export const keepStatusKey = (taskId: number) => `keep_status:${taskId}`;

export async function cancelTask(store: TaskStore, task: Task, by: string, opts: { keepStatus?: boolean } = {}): Promise<Task | null> {
  // Set first, so nothing that sees the task cancelled writes the status before it knows.
  if (opts.keepStatus) await store.setCursor(keepStatusKey(task.id), '1');
  return store.transition(task.id, OPEN, 'cancelled', {}, { type: 'task.cancelled', payload: { by } });
}

export async function closeTaskDone(store: TaskStore, task: Task, by: string): Promise<Task | null> {
  return store.transition(task.id, OPEN, 'done', {}, { type: 'task.done', payload: { by } });
}
