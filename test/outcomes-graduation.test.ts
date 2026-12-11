import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Outcome, StoredDecision } from '../src/ledger.ts';
import { buildReport } from '../src/outcomes.ts';

const dec = (pr: number, createdAt: string): StoredDecision =>
  ({ id: pr, project: 'web', prNumber: pr, headSha: 's', baseSha: 'b', policyHash: 'h', policySource: 'x', mode: 'observe', deterministicTier: 'low', llmTier: null, finalTier: 'low', verdict: 'would_auto_merge', reasons: [], tripwires: [], llm: null, createdAt, title: 't', url: 'u', author: 'a' }) as StoredDecision;
const merged = (pr: number, o: Partial<Outcome> = {}): [string, Outcome] => [`web#${pr}`, { project: 'web', prNumber: pr, state: 'merged', approvals: 1, changesRequested: 0, reverted: false, ...o }];

describe('graduation after a drop-back', () => {
  const old = Array.from({ length: 31 }, (_, i) => dec(i + 1, '2026-11-01T00:00:00Z'));
  const fresh = [dec(100, '2026-12-05T00:00:00Z'), dec(101, '2026-12-06T00:00:00Z')];
  const outcomes = new Map([...old, ...fresh].map((d) => merged(d.prNumber)));

  it('no opts keeps today\'s numbers', () => {
    const low = buildReport('web', [...old, ...fresh], outcomes).tiers.find((t) => t.tier === 'low')!;
    assert.equal(low.settled, 33);
    assert.equal(low.graduates, true);
  });

  it('restarts the count after a drop-back', () => {
    const low = buildReport('web', [...old, ...fresh], outcomes, { since: { low: '2026-12-01T00:00:00Z' } }).tiers.find((t) => t.tier === 'low')!;
    assert.equal(low.settled, 2);
    assert.equal(low.graduates, false);
    assert.equal(buildReport('web', [...old, ...fresh], outcomes, { since: { medium: '2026-12-01T00:00:00Z' } }).tiers[0].settled, 33, 'other tiers unaffected');
  });

  it('auto-merged PRs count reverts but not settled', () => {
    const o = new Map(outcomes);
    o.set('web#101', merged(101, { reverted: true, changesRequested: 1 })[1]);
    const low = buildReport('web', [...old, ...fresh], o, { autoMerged: new Set([100, 101]) }).tiers.find((t) => t.tier === 'low')!;
    assert.equal(low.settled, 31);
    assert.equal(low.objections, 0);
    assert.equal(low.reverts, 1);
    assert.equal(low.graduates, false);
  });
});
