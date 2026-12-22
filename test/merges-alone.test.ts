import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergesAlone } from '../src/api/views.ts';

const dec = { verdict: 'would_auto_merge', finalTier: 'medium', headSha: 'abc' } as const;
const on = { mode: 'enforce', tiersOn: new Set(['medium']), killed: false } as const;
const report = (verdict: string, headSha = 'abc') => ({ headSha, verdict });

describe('does this PR merge without a person', () => {
  it('only when the tier is switched on and nothing holds the check for someone', () => {
    assert.equal(mergesAlone(dec, on, null), true);
    assert.equal(mergesAlone(dec, { ...on, tiersOn: new Set() }, null), false);
    assert.equal(mergesAlone(dec, { ...on, killed: true }, null), false);
    assert.equal(mergesAlone(dec, on, report('pending||needs approval from ann')), false);
    assert.equal(mergesAlone(dec, on, report('pending||waiting for CI')), true);
    assert.equal(mergesAlone(dec, on, report('pending||waiting for your approval in Masna', 'old')), true);
  });
});
