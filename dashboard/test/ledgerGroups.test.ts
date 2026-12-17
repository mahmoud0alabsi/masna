import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupEvents } from '../lib/ledgerGroups.ts';

const ev = (seq: number, type: string, payload: object = {}) => ({ seq, ts: '2026-12-13T10:00:00Z', project: 'p', type, payload, hash: '', prevHash: '' }) as never;

describe('groupEvents', () => {
  it('groups by PR, then task, then settings, newest group first', () => {
    const g = groupEvents([
      ev(9, 'config.workers_changed', { jobs: 8 }),
      ev(8, 'enforce.merged', { pr: 17 }),
      ev(7, 'task.done', { task: 3, pr: 17 }),
      ev(6, 'task.approved', { task: 3 }),
      ev(5, 'pr.opened', { pr: 17, task: 3, title: 'Add an FAQ section' }),
      ev(4, 'config.changed', {}),
      ev(3, 'poll.error', {}),
    ]);
    assert.deepEqual(
      g.map((x) => [x.title, x.events.map((e: { seq: number }) => e.seq)]),
      [
        ['Settings', [9, 4]],
        ['PR #17 · Add an FAQ section', [8, 7, 5]],
        ['Task #3', [6]],
        ['Other', [3]],
      ],
    );
  });
});
