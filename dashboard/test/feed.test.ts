import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FeedEntry } from '@api/types.ts';
import { groupFeed } from '../lib/feed.ts';

const ev = (seq: number, min: number, text: string, pr?: number, type = 'gate.decision'): FeedEntry => ({
  seq,
  ts: new Date(Date.UTC(2026, 11, 13, 10, min)).toISOString(),
  project: 'p',
  type,
  text,
  pr,
  signal: 'needs_person',
});

describe('grouped feed', () => {
  it('groups repeats inside the window', () => {
    const g = groupFeed([ev(9, 9, 'PR #11: needs human (high risk)', 11), ev(8, 8, 'PR #12: needs human (high risk)', 12), ev(7, 7, 'PR #10: needs human (medium risk)', 10)], 10 * 60_000);
    assert.equal(g.length, 1);
    assert.equal(g[0].text, '3 PRs need a person (#11, #12, #10)');
    assert.deepEqual(g[0].prs, [11, 12, 10]);
    assert.equal(g[0].count, 3);
  });
  it('keeps single events, other types and events outside the window as they are', () => {
    const g = groupFeed([ev(3, 30, 'PR #17 merged', 17, 'pr.outcome'), ev(2, 20, 'PR #4: needs human (medium risk)', 4), ev(1, 5, 'PR #5: needs human (medium risk)', 5)], 10 * 60_000);
    assert.deepEqual(g.map((x) => x.text), ['PR #17 merged', 'PR #4: needs human (medium risk)', 'PR #5: needs human (medium risk)']);
    assert.deepEqual(g.map((x) => x.count), [1, 1, 1]);
  });
  it('does not merge different wording or events without a PR', () => {
    const g = groupFeed([ev(3, 9, 'PR #4: watching CI after the merge', 4, 'revert.watching'), ev(2, 8, 'PR #5: clean', 5, 'revert.watching'), ev(1, 7, 'Task created', undefined, 'task.created')], 600_000);
    assert.equal(g.length, 3);
  });
  it('words other grouped types by their label', () => {
    const g = groupFeed([ev(2, 9, 'PR #4: clean', 4, 'revert.clean'), ev(1, 8, 'PR #5: clean', 5, 'revert.clean')], 600_000);
    assert.equal(g[0].text, 'Merge stayed green for 2 PRs (#4, #5)');
  });
  it('shortens long PR lists', () => {
    const many = Array.from({ length: 9 }, (_, i) => ev(20 - i, 9, `PR #${i + 1}: needs human (high risk)`, i + 1));
    assert.equal(groupFeed(many, 600_000)[0].text, '9 PRs need a person (#1, #2, #3, …)');
  });
  it('counts each PR once when it repeats inside a group', () => {
    const g = groupFeed([ev(3, 9, 'PR #5: needs human (high risk)', 5), ev(2, 8, 'PR #5: needs human (high risk)', 5), ev(1, 7, 'PR #7: needs human (medium risk)', 7)], 600_000);
    assert.equal(g[0].text, '2 PRs need a person (#5, #7)');
    assert.deepEqual(g[0].prs, [5, 7]);
    assert.equal(g[0].link, 'needs_you');
  });
  it('shows a group of one PR as its newest event', () => {
    const g = groupFeed([ev(3, 9, 'PR #5: needs human (high risk)', 5), ev(2, 8, 'PR #5: needs human (high risk)', 5)], 600_000);
    assert.equal(g.length, 1);
    assert.equal(g[0].text, 'PR #5: needs human (high risk)');
    assert.equal(g[0].count, 1);
    assert.equal(g[0].link, null);
  });
  it('words merged and closed groups plainly and links only the needs-you group', () => {
    const merged = groupFeed([ev(2, 9, 'PR #4 merged', 4, 'pr.outcome'), ev(1, 8, 'PR #5 merged', 5, 'pr.outcome')], 600_000);
    assert.equal(merged[0].text, '2 PRs merged (#4, #5)');
    assert.equal(merged[0].link, null);
    const closed = groupFeed([ev(2, 9, 'PR #4 closed', 4, 'pr.outcome'), ev(1, 8, 'PR #5 closed', 5, 'pr.outcome')], 600_000);
    assert.equal(closed[0].text, '2 PRs closed (#4, #5)');
  });
});
