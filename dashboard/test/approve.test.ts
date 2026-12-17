import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { approveBlocked } from '../lib/approve.ts';

describe('approveBlocked', () => {
  it('allows an open PR waiting for a person with CI passing', () => {
    assert.equal(approveBlocked({ open: true, verdict: 'needs_human', ci: 'passing' }), null);
    assert.equal(approveBlocked({ open: true, verdict: 'would_auto_merge', ci: 'passing' }), null);
  });
  it('says why it cannot', () => {
    assert.match(approveBlocked({ open: false, verdict: 'needs_human', ci: 'passing' })!, /no longer open/);
    assert.match(approveBlocked({ open: true, verdict: 'blocked', ci: 'passing' })!, /does not let/);
    assert.match(approveBlocked({ open: true, verdict: 'needs_human', ci: 'failing' })!, /failing/);
    assert.match(approveBlocked({ open: true, verdict: 'needs_human', ci: 'running' })!, /Waiting for CI/);
    assert.match(approveBlocked({ open: true, verdict: 'needs_human', ci: null })!, /Waiting for CI/);
  });
});
