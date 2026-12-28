import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { overlapsOf } from '../src/tasks/overlap.ts';
import type { Task } from '../src/tasks/types.ts';

const task = (id: number, state: Task['state'], planFiles: string[], over: Partial<Task> = {}): Task =>
  ({ id, num: id, project: 'web', source: 'dashboard', title: `task ${id}`, state, planFiles, approvedBy: 'you', prNumber: null, prUrl: null, ...over }) as Task;

describe('overlapping work', () => {
  const mine = task(5, 'plan_review', ['src/a.ts', 'src/b.ts'], { approvedBy: null });

  it('names the unmerged tasks whose plans touch the same files', () => {
    const others = [
      task(4, 'pr_open', ['src/b.ts', 'src/z.ts'], { prNumber: 12, prUrl: 'https://github.com/o/r/pull/12' }),
      task(3, 'building', ['./src/a.ts']),
      task(2, 'building', ['src/other.ts']),
    ];
    assert.deepEqual(overlapsOf(mine, [mine, ...others]), [
      { task: 4, num: 4, title: 'task 4', state: 'pr_open', pr: { number: 12, url: 'https://github.com/o/r/pull/12' }, files: ['src/b.ts'] },
      { task: 3, num: 3, title: 'task 3', state: 'building', files: ['src/a.ts'] },
    ]);
  });

  it('ignores finished work, unapproved plans, other projects and reviews of your PRs', () => {
    const others = [
      task(1, 'done', ['src/a.ts']), task(2, 'cancelled', ['src/a.ts']), task(3, 'plan_review', ['src/a.ts'], { approvedBy: null }),
      task(4, 'stuck', ['src/a.ts'], { approvedBy: null }), task(6, 'building', ['src/a.ts'], { project: 'api' }), task(7, 'pr_open', ['src/a.ts'], { source: 'pr' }),
    ];
    assert.deepEqual(overlapsOf(mine, others), []);
  });

  it('only speaks while the plan waits for you', () => {
    assert.deepEqual(overlapsOf({ ...mine, state: 'building' }, [task(3, 'building', ['src/a.ts'])]), []);
  });
});
