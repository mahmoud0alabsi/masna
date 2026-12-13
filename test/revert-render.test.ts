import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatReverts } from '../src/revert/render.ts';
import type { MergeWatch } from '../src/revert/store.ts';

const watch = (o: Partial<MergeWatch> = {}): MergeWatch => ({
  project: 'web', pr: 7, title: 'PR 7', mergeSha: 'm'.repeat(40), beforeSha: 'b'.repeat(40), mergedAt: '2026-12-11T10:00:00Z', auto: true,
  status: 'revert_open', check: 'test', runUrl: 'https://github.com/acme/web/actions/runs/77', revertPr: 12, revertSha: 'r7', autoMerge: true,
  revertOpenedAt: '2026-12-11T10:20:00Z', reason: null, updatedAt: '2026-12-11T10:20:00Z', failedRunId: 5, confirmBy: 'rerun', groupPrs: null, ...o,
});

describe('revert: how a watch reads', () => {
  it('factory reverts prints one line per watch', () => {
    const out = formatReverts([watch(), watch({ pr: 8, status: 'skipped', check: null, revertPr: null, reason: 'fixed forward: test passes on main again' })]);
    assert.match(out, /^web #7\s+revert open\s+test → #12/m);
    assert.match(out, /^web #8\s+skipped\s+\(fixed forward: test passes on main again\)/m);
    assert.equal(formatReverts([]), 'No merges watched yet.');
  });
});
