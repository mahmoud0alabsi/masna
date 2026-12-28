// Which unmerged work touches the files a waiting plan lists, so a person can see the clash before
// approving. Plans list their files, so this needs no agent and no call to GitHub.

import type { Task, TaskState } from './types.ts';

export interface Overlap {
  task: number;
  num: number;
  title: string;
  state: TaskState;
  pr?: { number: number; url: string | null };
  files: string[];
}

/** Approved work that has not merged yet. */
const UNMERGED: TaskState[] = ['approved', 'building', 'reviewing', 'fixing', 'pr_open', 'stuck'];

const clean = (f: string) => f.replace(/^\.\//, '');

export function overlapsOf(task: Task, all: Task[]): Overlap[] {
  if (task.state !== 'plan_review') return [];
  const mine = new Set(task.planFiles.map(clean));
  return all.flatMap((o) => {
    // A task stuck before its plan was approved has no work of its own yet.
    if (o.id === task.id || o.project !== task.project || o.source === 'pr' || !o.approvedBy || !UNMERGED.includes(o.state)) return [];
    const files = o.planFiles.map(clean).filter((f) => mine.has(f));
    return files.length ? [{ task: o.id, num: o.num, title: o.title, state: o.state, ...(o.prNumber ? { pr: { number: o.prNumber, url: o.prUrl } } : {}), files }] : [];
  });
}
