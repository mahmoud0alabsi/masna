import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { approvalState, ciState, computeCheck, requiredGroups, type ApprovalInput, type CheckInput, type ReviewInfo } from '../src/enforce/check.ts';
import { ownersFor, parseCodeowners } from '../src/enforce/codeowners.ts';
import type { GateDecision } from '../src/gate.ts';
import { parsePolicy } from '../src/policy.ts';
import type { Verdict } from '../src/types.ts';
import { file, pr } from './helpers.ts';

const decision = (verdict: Verdict, over: Partial<GateDecision> = {}): GateDecision =>
  ({ project: 'web', prNumber: 7, headSha: 'head', baseSha: 'base', policyHash: 'h', policySource: 's', mode: 'enforce', deterministicTier: 'low', finalTier: 'low', verdict, reasons: ['all low-risk paths'], tripwires: [], facts: pr([file('src/a.ts')]), ...over }) as GateDecision;

describe('ciState', () => {
  const ok = { name: 'test', status: 'completed' as const, conclusion: 'success' };
  it('a listed check not yet reported is pending', () => {
    assert.deepEqual(ciState(['test', 'lint'], [ok], []), { state: 'pending', missing: ['lint'], failed: [] });
  });
  it('a failed listed check fails', () => {
    assert.equal(ciState(['test', 'lint'], [ok], [{ context: 'lint', state: 'error' }]).state, 'failure');
  });
  it('unlisted checks are ignored', () => {
    assert.equal(ciState(['test'], [ok, { name: 'flaky', status: 'completed', conclusion: 'failure' }], []).state, 'success');
  });
  it("the factory's own check never counts as CI", () => {
    assert.equal(ciState(['masna/gate'], [{ name: 'masna/gate', status: 'completed', conclusion: 'success' }], []).state, 'pending');
    assert.equal(ciState(['test'], [{ name: 'test', status: 'completed', conclusion: 'success' }, { name: 'masna/gate', status: 'in_progress' }], []).state, 'success');
  });
  it('neutral and skipped pass; a running check is pending', () => {
    assert.equal(ciState(['a', 'b'], [{ name: 'a', status: 'completed', conclusion: 'neutral' }, { name: 'b', status: 'completed', conclusion: 'skipped' }], []).state, 'success');
    assert.equal(ciState(['a'], [{ name: 'a', status: 'in_progress' }], []).state, 'pending');
  });
  it('the latest run of a check wins when it was re-run', () => {
    assert.equal(ciState(['a'], [{ name: 'a', status: 'completed', conclusion: 'failure', id: 1 }, { name: 'a', status: 'completed', conclusion: 'success', id: 2 }], []).state, 'success');
  });
});

describe('approvalState', () => {
  const r = (user: string, state: string, commitId = 'head', submittedAt = '2026-12-10T00:00:00Z'): ReviewInfo => ({ user, state, commitId, submittedAt });
  const base: ApprovalInput = { reviews: [], headSha: 'head', author: 'dev', factoryLogin: 'masna[bot]', writers: new Set(['ann', 'bob', 'sara', 'dev', 'masna[bot]', 'renovate[bot]']), required: [] };

  it('the author, bots and the factory never count', () => {
    const s = approvalState({ ...base, reviews: [r('dev', 'APPROVED'), r('renovate[bot]', 'APPROVED'), r('masna[bot]', 'APPROVED'), { ...r('ci', 'APPROVED'), isBot: true }] });
    assert.equal(s.approved, false);
    assert.deepEqual(s.approvers, []);
  });
  it('an approval on an older commit does not count', () => {
    assert.equal(approvalState({ ...base, reviews: [r('ann', 'APPROVED', 'old')] }).approved, false);
  });
  it('but survives a factory update-branch commit', () => {
    assert.equal(approvalState({ ...base, reviews: [r('ann', 'APPROVED', 'old')], factoryUpdate: { from: 'old' } }).approved, true);
  });
  it('latest review per person wins, and comments do not reset an approval', () => {
    const s = approvalState({ ...base, reviews: [r('ann', 'APPROVED'), r('ann', 'CHANGES_REQUESTED')] });
    assert.deepEqual(s.changesRequestedBy, ['ann']);
    assert.equal(s.approved, false);
    assert.equal(approvalState({ ...base, reviews: [r('ann', 'APPROVED'), r('ann', 'COMMENTED')] }).approved, true);
    assert.equal(approvalState({ ...base, reviews: [r('ann', 'CHANGES_REQUESTED'), r('ann', 'DISMISSED')] }).changesRequestedBy.length, 0);
  });
  it('a change request on an older commit still blocks', () => {
    assert.deepEqual(approvalState({ ...base, reviews: [r('bob', 'APPROVED'), r('ann', 'CHANGES_REQUESTED', 'old')] }).changesRequestedBy, ['ann']);
  });
  it('a code owner must approve their paths', () => {
    const s = approvalState({ ...base, required: [['sara']], reviews: [r('bob', 'APPROVED')] });
    assert.equal(s.approved, false);
    assert.deepEqual(s.missing, [['sara']]);
    assert.equal(approvalState({ ...base, required: [['sara']], reviews: [r('Sara', 'APPROVED')] }).approved, true, 'logins compare case-insensitively');
  });
  it('people without write access do not count', () => {
    assert.equal(approvalState({ ...base, reviews: [r('stranger', 'APPROVED')] }).approved, false);
    assert.equal(approvalState({ ...base, reviews: [r('bob', 'APPROVED'), r('stranger', 'CHANGES_REQUESTED')] }).approved, true);
  });
});

describe('requiredGroups', () => {
  it('combines policy approval rules (as GitHub logins) and CODEOWNERS', () => {
    const policy = parsePolicy('version: 1\npeople:\n  sara: { github: sara-gh }\n  omar: {}\napprovals:\n  - paths: ["src/billing/**"]\n    approvers: [sara, omar]\n');
    const owners = parseCodeowners('* @acme/core\n/docs/ @writer\n');
    assert.deepEqual(requiredGroups(policy, owners, ['src/billing/x.ts', 'docs/a.md']), [['sara-gh', 'omar'], ['acme/core'], ['writer']]);
    assert.deepEqual(requiredGroups(policy, null, ['src/a.ts']), []);
  });
});

describe('codeowners', () => {
  const rules = parseCodeowners('# owners\n*       @acme/core\n*.md    @writer\n/src/billing/ @sara @omar\ndocs    @docs-team\n\n/build/*.js @ops\n');
  it('last matching rule wins', () => {
    assert.deepEqual(ownersFor(rules, ['src/billing/charge.ts']), [['sara', 'omar']]);
    assert.deepEqual(ownersFor(rules, ['src/billing/README.md']), [['sara', 'omar']], 'the later directory rule beats the earlier *.md');
    assert.deepEqual(ownersFor(rules, ['README.md']), [['writer']]);
  });
  it('directory and glob patterns', () => {
    assert.deepEqual(ownersFor(rules, ['a/docs/x.ts']), [['docs-team']]);
    assert.deepEqual(ownersFor(rules, ['build/out.js']), [['ops']]);
    assert.deepEqual(ownersFor(rules, ['build/deep/out.js']), [['acme/core']]);
  });
  it('a path with no owners adds no requirement, and identical sets appear once', () => {
    assert.deepEqual(ownersFor(parseCodeowners('/src/ @a\n/lib/ \n'), ['lib/x.ts', 'README']), []);
    assert.deepEqual(ownersFor(rules, ['src/x.ts', 'src/y.ts']), [['acme/core']]);
  });
});

describe('computeCheck', () => {
  const green = { state: 'success' as const, missing: [], failed: [] };
  const none = { approved: false, changesRequestedBy: [], missing: [], approvers: [] };
  const yes = { approved: true, changesRequestedBy: [], missing: [], approvers: ['ann'] };
  const base: CheckInput = { decision: decision('would_auto_merge'), ci: green, approval: none, tierOn: true, killed: false, intoDefault: true, rulesOk: true };

  it('success says why for an auto-eligible PR in an enabled tier', () => {
    const r = computeCheck(base);
    assert.equal(r.state, 'success');
    assert.equal(r.auto, true);
    assert.match(r.title, /auto-merge: low risk, tier enabled/);
  });
  it('no CI listed is pending, never green', () => {
    const ci = ciState([], [{ name: 'test', status: 'completed', conclusion: 'success' }], []);
    assert.equal(ci.state, 'pending');
    const r = computeCheck({ ...base, ci });
    assert.equal(r.state, 'pending');
    assert.match(r.title, /no CI listed/);
  });
  it('no CI listed: a person\'s approval passes it, and no tier ever does', () => {
    const ci = ciState([], [], []);
    const waiting = computeCheck({ ...base, ci });
    assert.equal(waiting.state, 'pending');
    assert.equal(waiting.auto, false);
    assert.match(waiting.title, /^waiting for your approval in Masna \(no CI listed\)$/);
    assert.match(waiting.summary, /--ci-check NAME/);
    const approved = computeCheck({ ...base, ci, approval: { ...none, approved: true, approvers: ['me'] } });
    assert.equal(approved.state, 'success');
    assert.equal(approved.auto, false);
    assert.equal(computeCheck({ ...base, ci, decision: decision('needs_human'), tierOn: false, verifiedRevert: true }).auto, false);
  });
  it('no CI listed: a check GitHub reports as failing or running still holds the PR', () => {
    const approval = { ...none, approved: true, approvers: ['me'] };
    const failed = computeCheck({ ...base, approval, ci: ciState([], [{ name: 'lint', status: 'completed', conclusion: 'failure' }], []) });
    assert.equal(failed.state, 'failure');
    assert.match(failed.title, /CI failing: lint/);
    const running = computeCheck({ ...base, approval, ci: ciState([], [], [{ context: 'deploy', state: 'pending' }]) });
    assert.equal(running.state, 'pending');
    assert.match(running.title, /waiting for CI: deploy/);
    assert.equal(ciState([], [{ name: 'masna/gate', status: 'in_progress' }], []).missing.length, 0);
  });
  it('an auto tier does not skip the owners of a path: they must approve', () => {
    const owners = { ...none, missing: [['sara']] };
    const r = computeCheck({ ...base, approval: owners });
    assert.equal(r.state, 'pending');
    assert.equal(r.auto, false);
    assert.match(r.title, /needs approval from sara/);
    assert.match(r.summary, /owners/);
  });
  it('a verified revert passes without its tier, but never with the kill switch on, broken rules, failing CI or missing owners', () => {
    const rev = { ...base, decision: decision('needs_human'), tierOn: false, verifiedRevert: true };
    const r = computeCheck(rev);
    assert.equal(r.state, 'success');
    assert.equal(r.auto, true);
    assert.match(r.title, /verified revert/);
    assert.equal(computeCheck({ ...rev, killed: true }).auto, false);
    assert.equal(computeCheck({ ...rev, rulesOk: false }).auto, false);
    assert.equal(computeCheck({ ...rev, ci: { state: 'failure', missing: [], failed: ['test'] } }).state, 'failure');
    assert.equal(computeCheck({ ...rev, approval: { ...none, missing: [['sara']] } }).state, 'pending');
    assert.equal(computeCheck({ ...rev, verifiedRevert: false }).auto, false, 'without it the high tier needs a person');
  });
  it('CI red beats an approval', () => {
    const r = computeCheck({ ...base, ci: { state: 'failure', missing: [], failed: ['test'] }, approval: yes });
    assert.equal(r.state, 'failure');
    assert.match(r.summary, /test/);
  });
  it('CI pending, a draft, or another base branch wait', () => {
    assert.equal(computeCheck({ ...base, ci: { state: 'pending', missing: ['lint'], failed: [] } }).state, 'pending');
    assert.equal(computeCheck({ ...base, decision: decision('not_ready'), approval: yes }).state, 'pending');
    assert.equal(computeCheck({ ...base, intoDefault: false, approval: yes }).state, 'pending');
  });
  it('a requested change blocks an auto-eligible PR', () => {
    const r = computeCheck({ ...base, approval: { ...yes, approved: false, changesRequestedBy: ['ann'] } });
    assert.equal(r.state, 'pending');
    assert.match(r.title, /changes requested by ann/);
  });
  it('kill switch makes an auto-eligible PR wait', () => {
    assert.equal(computeCheck({ ...base, killed: true }).state, 'pending');
  });
  it('rules mismatch makes an auto-eligible PR wait', () => {
    assert.equal(computeCheck({ ...base, rulesOk: false }).state, 'pending');
  });
  it('a tier that is off waits for a person, and an approval passes it', () => {
    const r = computeCheck({ ...base, tierOn: false });
    assert.equal(r.state, 'pending');
    assert.match(r.title, /waiting for your approval in Masna/);
    assert.match(r.summary, /not a stuck workflow/);
    const ok = computeCheck({ ...base, tierOn: false, approval: yes });
    assert.equal(ok.state, 'success');
    assert.equal(ok.auto, false);
  });
  it('needs-human PRs list who must approve and why', () => {
    const r = computeCheck({ ...base, decision: decision('needs_human', { reasons: ['high tier always needs a human'] }), approval: { ...none, missing: [['sara', 'omar']] } });
    assert.equal(r.state, 'pending');
    assert.match(r.title, /needs approval from sara or omar/);
    assert.match(r.summary, /high tier always needs a human/);
  });
  it('a blocked verdict with green listed CI still needs a person', () => {
    assert.equal(computeCheck({ ...base, decision: decision('blocked') }).state, 'pending');
  });
});
