// Whether an approved task may start building. A project builds `tasks_at_once` tasks at a time
// (one unless set). Above one, a task that changes a file another task's unmerged work changes also
// waits, until that pull request is merged or closed: it then builds on top of those changes. A
// stuck or paused task still holds its files, since its work is still coming.

import type { ProjectConfig } from '../config.ts';
import { diffSnapshotKey, parseSnapshot } from './diff-snapshot.ts';
import { holdOf } from './holds.ts';
import type { TaskStore } from './store.ts';
import { BUILD_SLOT_STATES, type Task } from './types.ts';

export interface Wait {
  /** 'full': the project already builds as many as it may. 'files': unmerged work changes the same files. */
  why: 'full' | 'files';
  /** The numbers of the tasks waited for, as people see them. */
  tasks: number[];
  /** The shared files, when why is 'files'. */
  files: string[];
}

/** The files a build changed that its plan did not list, kept by the pipeline's review. */
export const driftKey = (taskId: number) => `drift:${taskId}`;

const clean = (f: string) => f.replace(/^\.\//, '');

/**
 * Started to build and not merged or closed yet. A review of a person's pull request is not work of
 * Masna's own, and a task stuck before its build has none.
 */
function unmerged(t: Task): boolean {
  if (t.source === 'pr') return false;
  if (t.state === 'stuck') return Boolean(t.prNumber) || (t.resumeState !== null && BUILD_SLOT_STATES.includes(t.resumeState));
  return BUILD_SLOT_STATES.includes(t.state) || t.state === 'test_review' || t.state === 'pr_open';
}

/** What a task is known to change: its plan's list, and what it has changed beyond it. */
async function filesOf(store: TaskStore, t: Task): Promise<Set<string>> {
  const outside: string[] = JSON.parse((await store.getCursor(driftKey(t.id))) || '[]');
  const saved = parseSnapshot(await store.getCursor(diffSnapshotKey(t.id)))?.patch ?? '';
  const changed = [...saved.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].flatMap((m) => [m[1], m[2]]);
  return new Set([...t.planFiles, ...outside, ...changed].map(clean));
}

/** What an approved task waits for before it builds; null when it may start. */
export async function waitFor(store: TaskStore, p: ProjectConfig, task: Task): Promise<Wait | null> {
  const others = (await store.list(p.id)).filter((o) => o.id !== task.id).sort((a, b) => a.num - b.num);
  const limit = p.tasksAtOnce ?? 1;
  // A task with no plan has no file list, so only the limit holds it.
  const mine = task.planFiles.map(clean);
  if (limit > 1 && mine.length) {
    const tasks: number[] = [];
    const shared = new Set<string>();
    for (const o of others.filter(unmerged)) {
      const theirs = await filesOf(store, o);
      const files = mine.filter((f) => theirs.has(f));
      if (files.length) tasks.push(o.num);
      for (const f of files) shared.add(f);
    }
    if (tasks.length) return { why: 'files', tasks, files: [...shared] };
  }
  const running: number[] = [];
  for (const o of others) if (BUILD_SLOT_STATES.includes(o.state) && !(await holdOf(store, o.id))) running.push(o.num);
  return running.length >= limit ? { why: 'full', tasks: running, files: [] } : null;
}
