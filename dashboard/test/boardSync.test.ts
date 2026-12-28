import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ProjectSummary } from '@api/types.ts';
import { boardsIn, dueOnReturn, syncLabel } from '../lib/boardSync.ts';

const p = (id: string, board?: boolean, pipeline = true) => ({ id, board, pipeline }) as ProjectSummary;

describe('Sync now', () => {
  it('is for the pages of a project with a GitHub board, or of all projects when one has a board', () => {
    const all = [p('a', true), p('b'), p('c', true, false)];
    assert.deepEqual(boardsIn(all, null), ['a']);
    assert.deepEqual(boardsIn(all, 'a'), ['a']);
    assert.deepEqual(boardsIn(all, 'b'), []);
    assert.deepEqual(boardsIn(null, null), []);
  });

  it('syncs on coming back only when visible, and not twice within 5 seconds', () => {
    assert.equal(dueOnReturn({ visible: true, last: 0, now: 100_000 }), true);
    assert.equal(dueOnReturn({ visible: false, last: 0, now: 100_000 }), false);
    assert.equal(dueOnReturn({ visible: true, last: 96_000, now: 100_000 }), false);
  });

  it('says what it is doing and what came of it', () => {
    assert.equal(syncLabel({ busy: false, result: null }), 'Sync now');
    assert.equal(syncLabel({ busy: true, result: null }), 'Syncing…');
    assert.equal(syncLabel({ busy: false, result: { ok: true, note: '2 new tasks.' } }), '2 new tasks.');
    assert.equal(syncLabel({ busy: false, result: { ok: false, error: 'x' } }), 'Sync failed');
  });
});
