import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { protectionProblems, type BranchRules } from '../src/enforce/protection.ts';

const gateOk: BranchRules = { requiredChecks: [{ context: 'software-factory/gate', appId: 42 }], requiredReviews: 0, strict: true, mergeQueue: false, allowAutoMerge: false, readable: { classic: true } };
const reviewsOk: BranchRules = { ...gateOk, requiredReviews: 1, allowAutoMerge: true };

describe('branch rules for each enforce style', () => {
  it('a correct setup has no problems', () => {
    assert.deepEqual(protectionProblems('gate', 'app', 42, gateOk), []);
    assert.deepEqual(protectionProblems('reviews', 'app', 42, reviewsOk), []);
    assert.deepEqual(protectionProblems('gate', 'app', 42, { ...gateOk, strict: false, mergeQueue: true }), []);
  });
  it('gate style needs the check, pinned to the App', () => {
    assert.match(protectionProblems('gate', 'app', 42, { ...gateOk, requiredChecks: [] }).join(), /Require the status check software-factory\/gate/);
    assert.match(protectionProblems('gate', 'app', 42, { ...gateOk, requiredChecks: [{ context: 'software-factory/gate', appId: null }] }).join(), /only from the factory's GitHub App/);
    assert.match(protectionProblems('gate', 'app', 42, { ...gateOk, requiredChecks: [{ context: 'software-factory/gate', appId: 7 }] }).join(), /only from the factory's GitHub App/);
  });
  it('the testing allowance accepts a branch with no rules in gate style only', () => {
    const none: BranchRules = { requiredChecks: [], requiredReviews: 0, strict: false, mergeQueue: false, allowAutoMerge: false, readable: { classic: true } };
    assert.deepEqual(protectionProblems('gate', 'token', null, none, { allowUnprotected: true }), []);
    assert.notDeepEqual(protectionProblems('gate', 'token', null, none), [], 'off unless asked for');
    assert.match(protectionProblems('reviews', 'token', null, none, { allowUnprotected: true }).join(), /approving review/, 'reviews style needs GitHub rules to work at all');
  });

  it('gate style refuses required reviews', () => {
    assert.match(protectionProblems('gate', 'app', 42, { ...gateOk, requiredReviews: 1 }).join(), /Turn off required reviews/);
  });
  it('gate style without a merge queue needs up-to-date branches', () => {
    assert.match(protectionProblems('gate', 'app', 42, { ...gateOk, strict: false }).join(), /up to date/);
  });
  it('reviews style needs reviews, the check and allow auto-merge', () => {
    const p = protectionProblems('reviews', 'app', 42, { ...gateOk, requiredChecks: [] }).join('\n');
    assert.match(p, /Require at least one approving review/);
    assert.match(p, /Require the status check software-factory\/gate/);
    assert.match(p, /Allow auto-merge/);
  });
  it('a token identity cannot be pinned and is not a problem here', () => {
    assert.deepEqual(protectionProblems('gate', 'token', null, { ...gateOk, requiredChecks: [{ context: 'software-factory/gate', appId: null }] }), []);
  });
});
