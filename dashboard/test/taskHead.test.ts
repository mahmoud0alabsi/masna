import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeOffer } from '../lib/approve.ts';
import { findingLink, findingList } from '../lib/findings.ts';
import { barLine, policyWords, stateChip, taskWhy } from '../lib/taskHead.ts';

const task = (o: object = {}) => ({ state: 'building', prNumber: null, stuckReason: null, resumeState: null, fixRounds: 0, fixGrant: 3, ...o });
const detail = (t: object = {}, o: object = {}) => ({ task: task(t), pr: null, runs: [], need: null, canApproveHere: true, approveNote: '', ...o }) as never;
const open = (waiting: string, o: object = {}) => detail({ state: 'pr_open', prNumber: 31 }, { pr: { state: 'open', waiting, checks: [], checksLive: false }, ...o });
const decision = { verdict: 'needs_human', finalTier: 'high', deterministicTier: 'medium', tripwires: [], policySource: 'repo:main:.masna/policy.yml' };
const pr = (o: object = {}) => ({ history: [decision], reasons: [{ id: 'size', detail: '2218' }], outcome: null, ci: 'passing', approvedBy: null, files: [{ path: 'a.ts' }, { path: 'b.ts' }], failing: null, refused: null, mergesAlone: false, branch: { name: 'masna/x', fromFork: false, willDelete: false }, ...o }) as never;
const text = (w: ReturnType<typeof taskWhy>) => w!.lead.map((s) => s.text).join('');

describe('the chip beside the title', () => {
  it('is coloured by who acts', () => {
    assert.deepEqual(stateChip(detail({ state: 'plan_review' })), { label: 'Approve the plan', tone: 'you' });
    assert.deepEqual(stateChip(detail({ state: 'test_review' })), { label: 'Check the tests', tone: 'you' });
    assert.deepEqual(stateChip(detail({ state: 'stuck' })), { label: 'Stuck', tone: 'bad' });
    assert.deepEqual(stateChip(detail({ state: 'building' })), { label: 'Building', tone: 'agent' });
    assert.deepEqual(stateChip(detail({ state: 'approved' })), { label: 'Approved', tone: 'masna' });
    assert.deepEqual(stateChip(detail({ state: 'cancelled' })), { label: 'Cancelled', tone: 'neutral' });
    assert.deepEqual(stateChip(detail({ state: 'done', prNumber: 3 }, { pr: { mergedBy: 'factory' } })), { label: 'Merged by Masna', tone: 'ok' });
    assert.deepEqual(stateChip(open('needs_you')), { label: 'Review and merge', tone: 'you' });
    assert.deepEqual(stateChip(open('auto_merging')), { label: 'Merging on its own', tone: 'masna' });
    assert.deepEqual(stateChip(open('needs_you', { runs: [{ endedAt: null }] })), { label: 'PR open', tone: 'masna' }, 'an agent is still at work on it');
  });
});

describe('why it needs you', () => {
  it('says nothing when nothing is asked', () => {
    for (const state of ['new', 'planning', 'building', 'reviewing', 'fixing', 'done', 'cancelled']) assert.equal(taskWhy(detail({ state })), null, state);
    assert.equal(taskWhy(open('auto_merging')), null);
    assert.equal(taskWhy(open('approved')), null);
    assert.equal(taskWhy(open('needs_you', { runs: [{ endedAt: null }] })), null);
  });

  it('gives the gate’s own sentence and the policy for a PR that waits for review', () => {
    const w = taskWhy(open('needs_you'), pr())!;
    assert.equal(w.tone, 'you');
    assert.equal(text(w), 'This PR changes 2 files. At 2218 lines it is over the small-change limit, so it is high risk, so Masna won’t merge it without you. CI is passing.');
    assert.deepEqual([w.fine, w.code], ['Decided by {file} on main.', '.masna/policy.yml']);
    assert.equal(text(taskWhy(open('needs_you'))), 'Review it, then merge.', 'before the PR is read');
  });

  it('says what failed when CI fails or the task is stuck', () => {
    const ci = taskWhy(open('ci_failing'), pr({ ci: 'failing', failing: [{ name: 'check', step: 'Run npm test', error: 'boom\nmore' }] }))!;
    assert.deepEqual([ci.tone, text(ci), ci.fine], ['bad', 'It cannot merge until CI passes. “npm test” in check failed.', 'boom']);
    const stuck = taskWhy(detail({ state: 'stuck', stuckReason: 'review still blocking after 3 fix rounds', fixRounds: 3 }))!;
    assert.deepEqual([stuck.tone, stuck.heading, text(stuck), stuck.fine], ['bad', 'This task is stuck', 'Review still blocking after 3 fix rounds.', '3 of 3 fix rounds used.']);
    assert.equal(text(taskWhy(detail({ state: 'stuck' }))), 'No reason was recorded.');
  });

  it('says who may approve a plan, and why the tests wait', () => {
    assert.match(taskWhy(detail({ state: 'plan_review' }))!.fine!, /^Anyone may approve/);
    const blocked = taskWhy(detail({ state: 'plan_review' }, { need: ['ana'], canApproveHere: false, approveNote: 'Sign in as ana.' }))!;
    assert.equal(blocked.fine, 'Needs approval from: ana. Sign in as ana.');
    assert.equal(taskWhy(detail({ state: 'plan_review' }, { need: { error: 'bad yaml' } }))!.tone, 'bad');
    assert.match(text(taskWhy(detail({ state: 'test_review' }, { tests: { waiting: { why: 'not_red' } } }))), /already pass on the old code/);
    assert.match(text(taskWhy(detail({ state: 'test_review' }))), /written before any code changed/);
  });

  it('reads a policy source as a file and a branch', () => {
    assert.deepEqual(policyWords('repo:main:.masna/policy.yml'), { file: '.masna/policy.yml', branch: 'main' });
    assert.deepEqual(policyWords('built-in'), { file: 'built-in', branch: null });
    assert.equal(policyWords(''), null);
  });
});

describe('the action bar', () => {
  it('is there only when the task waits for you or is stuck', () => {
    for (const state of ['new', 'planning', 'building', 'reviewing', 'fixing', 'done', 'cancelled', 'approved']) assert.equal(barLine(detail({ state })), null, state);
    assert.equal(barLine(open('auto_merging'), pr()), null);
    assert.equal(barLine(open('pending'), pr()), null);
    assert.equal(barLine(detail({ state: 'plan_review' }))!.tone, 'you');
    assert.equal(barLine(detail({ state: 'test_review' }))!.tone, 'you');
  });

  it('says how the checks went and what happens to the branch', () => {
    assert.deepEqual(barLine(open('needs_you'), pr()), { tone: 'ok', text: 'Checks passed. Merging keeps the branch.' });
    assert.equal(barLine(open('needs_you'), pr({ ci: null, branch: { name: 'x', fromFork: false, willDelete: true } }))!.text, 'No checks reported yet. Merging deletes the branch.');
    assert.equal(barLine(open('needs_you'), pr({ ci: 'running', branch: { name: 'x', fromFork: true, willDelete: false } }))!.text, 'Checks are still running.');
    assert.equal(barLine(open('ci_failing'), pr())!.tone, 'bad');
  });

  it('says what a retry does for a stuck task', () => {
    assert.equal(barLine(detail({ state: 'stuck', resumeState: 'building' }))!.text, 'Retry picks it up where it stopped.');
    assert.equal(barLine(detail({ state: 'stuck', resumeState: 'fixing', fixRounds: 3 }))!.text, 'The fix rounds are used up. Retry allows more.');
  });

  it('offers to merge here when allowed, else a review on GitHub', () => {
    const p = { open: true, verdict: 'needs_human', ci: 'passing' as const, mayMerge: true, mergeBlocked: null, approvedBy: null, needsPerson: true, onGitHub: true };
    assert.deepEqual(mergeOffer(p), { kind: 'here', blocked: null, hint: null });
    assert.deepEqual(mergeOffer({ ...p, ci: 'failing' }), { kind: 'here', blocked: 'CI is failing.', hint: 'Turns on once CI passes' });
    assert.equal(mergeOffer({ ...p, ci: null })!.hint, 'Waiting for CI to pass.');
    assert.deepEqual(mergeOffer({ ...p, mergeBlocked: 'The project is in observe mode.' }), { kind: 'github', blocked: null, hint: 'Merging from here is off: the project is in observe mode' });
    assert.equal(mergeOffer({ ...p, mayMerge: false })!.kind, 'github');
    assert.equal(mergeOffer({ ...p, approvedBy: 'me' }), null);
    assert.equal(mergeOffer({ ...p, open: false }), null);
    assert.equal(mergeOffer({ ...p, mayMerge: false, verdict: 'pending', needsPerson: false }), null);
  });
});

describe('what the reviewers found', () => {
  const f = (o: object) => ({ severity: 'minor', message: 'From and To default to the same account. Move To off From.', ...o }) as never;

  it('splits what is worth a look from what was minor and settled, blocking first', () => {
    const l = findingList([f({ debate: 'downgraded', challenge: 'Only hand-edited data.' }), f({ debate: 'agreed', priority: 2 }), f({ severity: 'blocking', debate: 'downgraded', message: 'Loses data' })]);
    assert.deepEqual(l.look.map((x) => x.severity), ['Blocking', 'Minor']);
    assert.equal(l.settled.length, 1);
    assert.equal(l.count, '2 worth a look, 1 minor and settled');
    assert.equal(findingList([]).count, 'Nothing found');
    assert.equal(findingList([f({ debate: 'downgraded' })]).count, '1 minor and settled');
  });

  it('gives one sentence, who raised it and who agreed', () => {
    const [a] = findingList([f({ debate: 'agreed', foundBy: 'General', file: 'src/T.tsx', lines: [14, 38] })]).look;
    assert.deepEqual([a.title, a.rest, a.who, a.where], ['From and To default to the same account.', 'Move To off From.', 'Reviewer and challenger agree.', 'src/T.tsx:14-38']);
    const who = (o: object) => findingList([f(o)]).look.concat(findingList([f(o)]).settled)[0].who;
    assert.equal(who({ foundBy: 'Tests', debate: 'agreed' }), 'Tests reviewer. Challenger agrees.');
    assert.equal(who({ debate: 'contested' }), 'Reviewer. The challenger disagrees.');
    assert.equal(who({ debate: 'downgraded' }), 'Reviewer. The challenger rated it lower.');
    assert.equal(who({ debate: 'added' }), 'Raised by the challenger.');
    assert.equal(who({ author: 'ana' }), '@ana on the pull request.');
    assert.equal(who({ ci: 'build' }), 'CI check build.');
    assert.equal(who({}), 'Reviewer.');
  });

  it('links a finding to its lines at the reviewed commit, only with a real repo and commit', () => {
    assert.equal(findingLink('me/app', 'abc1234', { file: 'src/a b.ts', lines: [3, 9] }), 'https://github.com/me/app/blob/abc1234/src/a%20b.ts#L3-L9');
    assert.equal(findingLink('me/app', 'abc1234', { file: 'a.ts', lines: [3, 3] }), 'https://github.com/me/app/blob/abc1234/a.ts#L3');
    assert.equal(findingLink('me/app', 'abc1234', { file: 'a.ts' }), 'https://github.com/me/app/blob/abc1234/a.ts');
    assert.equal(findingLink('me/app', null, { file: 'a.ts' }), null);
    assert.equal(findingLink('javascript:alert(1)', 'abc1234', { file: 'a.ts' }), null);
    assert.equal(findingLink('me/app', 'abc1234', {}), null);
  });
});
