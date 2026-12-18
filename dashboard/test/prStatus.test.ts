import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { prStatus, whyList, type PrStatusInput } from '../lib/prStatus.ts';

const base: PrStatusInput = {
  verdict: 'needs_human', tier: 'high', ruleTier: 'high', tripwires: [], reasons: [{ id: 'policy-high' }, { id: 'start', detail: 'dependencies-and-build' }],
  state: 'open', ci: 'failing', approvedBy: null, canMerge: true, mergeBlocked: null, files: [{ path: 'package.json' }],
};

describe('where a PR stands', () => {
  it('says why it waits for you, naming the rule and the files it covers', () => {
    const s = prStatus(base);
    assert.equal(s.title, 'Waiting for you');
    assert.match(s.lead, /high risk/);
    assert.deepEqual(s.why, ['It changes package.json, and the rule “dependencies-and-build” rates that high risk', 'High risk always needs a person']);
  });
  it('puts fixing CI first when it fails, and approving here last', () => {
    const s = prStatus(base);
    assert.deepEqual(s.checks.map((c) => [c.label, c.mark]), [['Your review', 'wait'], ['CI', 'bad']]);
    assert.deepEqual(s.next.map((n) => n.action), ['checks', 'files', 'approve']);
    assert.match(s.next[2].text, /once CI passes/);
  });
  it('sends you to GitHub when the dashboard cannot merge', () => {
    const s = prStatus({ ...base, ci: 'passing', canMerge: false, mergeBlocked: 'Observe mode.' });
    assert.deepEqual(s.next.map((n) => n.action), ['files', 'github']);
    assert.match(s.next[1].text, /Observe mode\)/);
  });
  it('puts specific reasons before the policy', () => {
    assert.deepEqual(whyList({ reasons: [{ id: 'policy-medium' }, { id: 'size', detail: '300' }], files: [], ruleTier: 'low' }), ['300 lines, over the small-change limit', 'Medium risk always needs a person']);
  });
  it('a merged PR is merged, whatever its old verdict', () => {
    const s = prStatus({ ...base, state: 'merged', approvedBy: 'sam' });
    assert.equal(s.title, 'Merged');
    assert.match(s.lead, /sam approved/);
    assert.equal(s.next.length, 0);
    assert.equal(s.whyTitle, 'Why it needed a person');
  });
  it('covers the other verdicts', () => {
    assert.equal(prStatus({ ...base, verdict: 'blocked' }).title, 'Blocked by CI');
    assert.equal(prStatus({ ...base, verdict: 'pending', ci: 'running' }).title, 'Waiting for CI');
    assert.equal(prStatus({ ...base, verdict: 'would_auto_merge', tier: 'low', ci: 'passing' }).title, 'Merging on its own');
    assert.equal(prStatus({ ...base, approvedBy: 'me' }).title, 'Approved, merging');
    assert.equal(prStatus({ ...base, state: 'closed' }).title, 'Closed without merging');
  });
});
