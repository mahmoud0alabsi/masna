import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatReverts, recentRevertsSection, watchSection } from '../src/revert/render.ts';
import type { MergeWatch } from '../src/revert/store.ts';

const watch = (o: Partial<MergeWatch> = {}): MergeWatch => ({
  project: 'web', pr: 7, title: 'PR 7', mergeSha: 'm'.repeat(40), beforeSha: 'b'.repeat(40), mergedAt: '2026-12-11T10:00:00Z', auto: true,
  status: 'revert_open', check: 'test', runUrl: 'https://github.com/acme/web/actions/runs/77', revertPr: 12, revertSha: 'r7', autoMerge: true,
  revertOpenedAt: '2026-12-11T10:20:00Z', reason: null, updatedAt: '2026-12-11T10:20:00Z', failedRunId: 5, confirmBy: 'rerun', groupPrs: null, ...o,
});

describe('revert: how a watch reads', () => {
  it('the PR page section names the check, links the run and the revert, and escapes what it shows', () => {
    const html = watchSection(watch({ check: '<img src=x onerror=alert(1)>', reason: '<b>x</b>' }), 'acme/web');
    assert.match(html, /After the merge/);
    assert.match(html, /a revert is open/);
    assert.match(html, /href="https:\/\/github\.com\/acme\/web\/pull\/12"/);
    assert.match(html, /href="https:\/\/github\.com\/acme\/web\/actions\/runs\/77"/);
    assert.match(html, /merge it on its own/);
    assert.doesNotMatch(html, /<img|<b>x/);
  });

  it('a run link that is not http(s) is not a link', () => {
    const html = watchSection(watch({ runUrl: 'javascript:alert(1)' }), 'acme/web');
    assert.doesNotMatch(html, /javascript:/);
  });

  it('no watch, no section; no reverts, no list', () => {
    assert.equal(watchSection(null, 'acme/web'), '');
    assert.equal(recentRevertsSection([], 'web'), '');
  });

  it('the project list shows PRs that broke the branch, not clean watches', () => {
    const html = recentRevertsSection([watch(), watch({ pr: 8, status: 'clean' }), watch({ pr: 9, status: 'reverted' })], 'web');
    assert.match(html, /Recent reverts/);
    assert.match(html, /\/projects\/web\/prs\/7/);
    assert.match(html, /\/projects\/web\/prs\/9/);
    assert.doesNotMatch(html, /\/prs\/8"/);
    assert.match(html, /revert open \(revert #12\)/);
    assert.doesNotMatch(html, /scope="col">Status</, 'no third column: phones hide it');
  });

  it('factory reverts prints one line per watch', () => {
    const out = formatReverts([watch(), watch({ pr: 8, status: 'skipped', check: null, revertPr: null, reason: 'fixed forward: test passes on main again' })]);
    assert.match(out, /^web #7\s+revert open\s+test → #12/m);
    assert.match(out, /^web #8\s+skipped\s+\(fixed forward: test passes on main again\)/m);
    assert.equal(formatReverts([]), 'No merges watched yet.');
  });
});
