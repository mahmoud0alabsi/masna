// Whether an approved task may start building. A project builds `tasks_at_once` tasks at a time
// (one unless set), and never two at once that change the same file: the second one waits until the
// first has its pull request. It does not wait for the merge, so the two can still conflict.

import type { ProjectConfig } from '../config.ts';
import { diffSnapshotKey, parseSnapshot } from './diff-snapshot.ts';
import { holdOf } from './holds.ts';
import type { TaskStore } from './store.ts';
import { BUILD_SLOT_STATES, type Task } from './types.ts';

export interface Wait {
  /** 'full': the project already builds as many as it may. 'files': one of them changes the same files. */
  why: 'full' | 'files';
  /** The numbers of the tasks waited for, as people see them. */
  tasks: number[];
  /** The shared files, when why is 'files'. */
  files: string[];
}

/** The files a build changed that its plan did not list, kept by the pipeline's review. */
export const driftKey = (taskId: number) => `drift:${taskId}`;

const clean = (f: string) => f.replace(/^\.\//, '');

/** What a running task is known to change: its plan's list, and what it has changed beyond it. */
async function filesOf(store: TaskStore, t: Task): Promise<Set<string>> {
  const outside: string[] = JSON.parse((await store.getCursor(driftKey(t.id))) || '[]');
  const saved = parseSnapshot(await store.getCursor(diffSnapshotKey(t.id)))?.patch ?? '';
  const changed = [...saved.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].flatMap((m) => [m[1], m[2]]);
  return new Set([...t.planFiles, ...outside, ...changed].map(clean));
}

/** What an approved task waits for before it builds; null when it may start. */
export async function waitFor(store: TaskStore, p: ProjectConfig, task: Task): Promise<Wait | null> {
  const running: Task[] = [];
  for (const o of await store.list(p.id)) {
    if (o.id !== task.id && BUILD_SLOT_STATES.includes(o.state) && !(await holdOf(store, o.id))) running.push(o);
  }
  running.sort((a, b) => a.num - b.num);
  // A task with no plan has no file list, so only the limit holds it.
  const mine = task.planFiles.map(clean);
  const limit = p.tasksAtOnce ?? 1;
  if (limit === 1) return running.length ? { why: 'full', tasks: running.map((o) => o.num), files: [] } : null;
  for (const o of running) {
    const theirs = await filesOf(store, o);
    const files = mine.filter((f) => theirs.has(f));
    if (files.length) return { why: 'files', tasks: [o.num], files };
  }
  return running.length >= limit ? { why: 'full', tasks: running.map((o) => o.num), files: [] } : null;
}
