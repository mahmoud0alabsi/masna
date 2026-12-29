import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { stagesFor } from '../lib/pipeline.ts';
import { reviewWhy } from '../lib/taskHead.ts';

const held = { reason: 'cost limit' as const, spent: 3.19, limit: 3 };
const step = { at: '2026-01-01T00:00:00Z', actor: 'Factory', links: [], stage: 'review' as const, current: true };

describe('a paused task', () => {
  it('marks its stage as waiting for you, not working', () => {
    const t = { state: 'fixing' as const, fixRounds: 0, fixGrant: 1, prNumber: 12, held };
    const marked = (x: object) => stagesFor({ ...t, ...x } as never).map((s) => s.state);
    assert.ok(!marked({ history: [{ ...step, kind: 'needs', text: 'Paused' }] }).includes('now'));
    assert.ok(!marked({}).includes('now'), 'a list row, which has no history');
    assert.ok(marked({ history: [{ ...step, kind: 'now', text: 'Fixing' }] }).includes('now'), 'the agent is finishing');
    assert.ok(marked({ liveRun: 4 }).includes('now'), 'the agent is finishing, on a list row');
  });

  it('says so on the Review tab', () => {
    const d = { task: { state: 'fixing', held }, pr: null, runs: [], tests: null, need: null, canApproveHere: false, approveNote: '' };
    const why = reviewWhy(d as never);
    assert.equal(why.tone, 'you');
    assert.match(why.lead[0].text, /^Paused: it has cost \$3\.19/);
  });
});
