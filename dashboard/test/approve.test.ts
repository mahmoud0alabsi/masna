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

  it('with no CI listed, only a failing or running check holds the PR', () => {
    const p = { open: true, verdict: 'needs_human', ciUnlisted: true };
    assert.equal(approveBlocked({ ...p, ci: null }), null);
    assert.equal(approveBlocked({ ...p, ci: 'passing' }), null);
    assert.match(approveBlocked({ ...p, ci: 'failing' })!, /failing/);
    assert.match(approveBlocked({ ...p, ci: 'running' })!, /Waiting for CI/);
  });
});
