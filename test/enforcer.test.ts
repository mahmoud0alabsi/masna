import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ProjectConfig } from '../src/config.ts';
import { Enforcer } from '../src/enforce/enforcer.ts';
import { EnforceState } from '../src/enforce/state.ts';
import type { GateDecision } from '../src/gate.ts';
import { Ledger } from '../src/ledger.ts';
import { parsePolicy } from '../src/policy.ts';
import { SqliteDb } from '../src/db.ts';
import type { Verdict } from '../src/types.ts';
import { FakeEnforceClient } from './fakes.ts';
import { file, pr, project } from './helpers.ts';

const POLICY = parsePolicy('version: 1\nauto_merge:\n  low: auto\n  medium: human\npeople:\n  sara: { github: sara }\napprovals:\n  - paths: ["src/billing/**"]\n    approvers: [sara]\n');

function decision(n: number, head: string, verdict: Verdict = 'would_auto_merge', files = [file('src/a.ts')]): GateDecision {
  return { project: 'web', prNumber: n, headSha: head, baseSha: 'base', policyHash: 'ph', policySource: 's', mode: 'enforce', deterministicTier: 'low', finalTier: verdict === 'needs_human' ? 'high' : 'low', verdict, reasons: ['r'], tripwires: [], facts: pr(files, { number: n, headSha: head, baseRef: 'main', author: 'dev' }) };
}

async function setup(over: Partial<ProjectConfig> = {}, opts: { tierOn?: boolean; verified?: Set<string>; held?: Set<number>; accepted?: Set<number>; dashboardUrl?: string } = { tierOn: true }) {
  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const state = new EnforceState(ledger, {});
  const client = new FakeEnforceClient();
  let clock = Date.now();
  const verified = opts.verified ?? new Set<string>();
  const enforcer = new Enforcer({ ledger, state, clientFor: () => client, log: () => {}, now: () => clock, dashboardUrl: opts.dashboardUrl, verifiedRevert: async (_p, n, head) => verified.has(`${n}@${head}`), heldRevert: async (_p, n) => (opts.held ?? new Set<number>()).has(n), acceptedOpen: async (_p, n) => (opts.accepted ?? new Set<number>()).has(n) });
  const p = project('web', { mode: 'enforce', enforce: { ciChecks: ['test'] }, ...over });
  if (opts.tierOn) await state.setTier('web', 'low', true, 'me', { graduates: true });
  const ctx = { policy: POLICY, defaultBranch: 'main' };
  const types = async () => (await ledger.events({ project: 'web' })).map((e) => e.type);
  return { ledger, state, client, enforcer, p, ctx, types, tick: (ms: number) => void (clock += ms) };
}

describe('enforcer: gate style', () => {
  it('the check run links to the PR page in the dashboard', async () => {
    const s = await setup({}, { tierOn: true, dashboardUrl: 'https://f.example' });
    s.client.pr(7, 'abc');
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.ok(s.client.posted.length > 0);
    assert.equal(s.client.posted.at(-1)!.detailsUrl, 'https://f.example/p/web/prs/7');
  });

  it('merges an auto-eligible PR with the judged sha', async () => {
    const s = await setup();
    s.client.pr(7, 'abc');
    const r = await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.equal(r.state, 'success');
    assert.deepEqual(s.client.merges, [{ pr: 7, sha: 'abc', method: 'squash' }]);
    assert.equal(s.client.posted[0].result.state, 'success');
    assert.ok((await s.types()).includes('enforce.merged'));
    assert.ok((await s.state.autoMerged('web')).has(7));
  });

  it('leaves a PR accepted with blocking findings open for a person to merge', async () => {
    const s = await setup({}, { tierOn: true, accepted: new Set([7]) });
    s.client.pr(7, 'abc');
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.deepEqual(s.client.merges, []);
  });

  it('a push after judging makes the merge fail, not land', async () => {
    const s = await setup();
    s.client.pr(7, 'abc');
    s.client.prs.get(7)!.headSha = 'pushed-later';
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.deepEqual(s.client.merges, []);
    // Even if GitHub still reports the old head, the merge is bound to the judged sha.
    s.client.pr(8, 'def');
    const d = decision(8, 'old-judged');
    s.client.runs.set('old-judged', s.client.runs.get('def')!);
    await s.enforcer.act(s.p, d, s.ctx);
    assert.deepEqual(s.client.merges, []);
    assert.ok(!(await s.types()).includes('enforce.merged'));
  });

  it('waits for a person when the tier is off', async () => {
    const s = await setup({}, { tierOn: false });
    s.client.pr(7, 'abc');
    const r = await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.equal(r.state, 'pending');
    assert.deepEqual(s.client.merges, []);
  });

  it('merges a needs-human PR once the right person approves', async () => {
    const s = await setup();
    s.client.pr(7, 'abc');
    const d = decision(7, 'abc', 'needs_human', [file('src/billing/charge.ts')]);
    s.client.reviewList.set(7, [{ user: 'bob', state: 'APPROVED', commitId: 'abc', submittedAt: '1' }]);
    assert.match((await s.enforcer.act(s.p, d, s.ctx)).title, /needs approval from sara/);
    assert.deepEqual(s.client.merges, []);
    s.client.reviewList.set(7, [{ user: 'sara', state: 'APPROVED', commitId: 'abc', submittedAt: '2' }]);
    assert.equal((await s.enforcer.act(s.p, d, s.ctx)).state, 'success');
    assert.equal(s.client.merges.length, 1);
    assert.ok(!(await s.state.autoMerged('web')).has(7), 'a person approved it: not auto-merged');
  });

  it('requires a CODEOWNERS team, expanded to its members', async () => {
    const s = await setup();
    s.client.pr(7, 'abc');
    s.client.files.set('main:.github/CODEOWNERS', '/docs/ @acme/writers\n');
    s.client.teams.set('acme/writers', ['ann']);
    const d = decision(7, 'abc', 'needs_human', [file('docs/a.md')]);
    s.client.reviewList.set(7, [{ user: 'bob', state: 'APPROVED', commitId: 'abc', submittedAt: '1' }]);
    assert.equal((await s.enforcer.act(s.p, d, s.ctx)).state, 'pending');
    s.client.reviewList.set(7, [{ user: 'ann', state: 'APPROVED', commitId: 'abc', submittedAt: '2' }]);
    assert.equal((await s.enforcer.act(s.p, d, s.ctx)).state, 'success');
  });

  it('never merges while CI is red, even approved', async () => {
    const s = await setup();
    s.client.pr(7, 'abc');
    s.client.runs.set('abc', [{ name: 'test', status: 'completed', conclusion: 'failure', id: 1 }]);
    s.client.reviewList.set(7, [{ user: 'ann', state: 'APPROVED', commitId: 'abc', submittedAt: '1' }]);
    assert.equal((await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx)).state, 'failure');
    assert.deepEqual(s.client.merges, []);
  });

  it('does nothing but post pending when the rules do not match the style', async () => {
    const s = await setup();
    s.client.pr(7, 'abc', { behind: true });
    s.client.rules.requiredReviews = 1;
    const r = await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.equal(r.state, 'pending');
    assert.match(r.summary, /Branch protection does not match/);
    assert.deepEqual([s.client.merges, s.client.updates, s.client.enqueued], [[], [], []]);
  });

  it('enqueues instead of merging when the repo has a merge queue', async () => {
    const s = await setup();
    s.client.pr(7, 'abc');
    s.client.rules.mergeQueue = true;
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.deepEqual(s.client.enqueued, ['PR_7'], 'once per head');
    assert.deepEqual(s.client.merges, []);
  });

  it('updates an out-of-date same-repo PR and leaves forks alone', async () => {
    const s = await setup();
    s.client.pr(7, 'abc', { behind: true });
    s.client.pr(8, 'def', { behind: true, fromFork: true });
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    await s.enforcer.act(s.p, decision(8, 'def'), s.ctx);
    assert.deepEqual(s.client.updates, [7]);
    assert.deepEqual(s.client.merges, []);
  });

  it('an approval survives the factory\'s own update-branch commit, not a person\'s push', async () => {
    const s = await setup({}, { tierOn: false });
    s.client.pr(7, 'abc', { behind: true });
    s.client.reviewList.set(7, [{ user: 'ann', state: 'APPROVED', commitId: 'abc', submittedAt: '1' }]);
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.deepEqual(s.client.updates, [7]);
    s.client.pr(7, 'merged-main');
    s.client.baseOnly.add('abc>merged-main');
    assert.equal((await s.enforcer.act(s.p, decision(7, 'merged-main'), s.ctx)).state, 'success');
    assert.equal(s.client.merges.length, 1);
    s.client.pr(9, 'human');
    s.client.reviewList.set(9, [{ user: 'ann', state: 'APPROVED', commitId: 'x', submittedAt: '1' }]);
    assert.equal((await s.enforcer.act(s.p, decision(9, 'human'), s.ctx)).state, 'pending');
  });

  it('a push on top of the factory\'s update (not a clean base merge) loses the approval', async () => {
    const s = await setup({}, { tierOn: false });
    s.client.pr(7, 'abc', { behind: true });
    s.client.reviewList.set(7, [{ user: 'ann', state: 'APPROVED', commitId: 'abc', submittedAt: '1' }]);
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    s.client.pr(7, 'evil-merge'); // two parents, first is abc, but it also edits code
    assert.equal((await s.enforcer.act(s.p, decision(7, 'evil-merge'), s.ctx)).state, 'pending');
    assert.deepEqual(s.client.merges, []);
  });

  it('outside enforce mode the check is approval-only and nothing merges', async () => {
    const s = await setup({ mode: 'advisory', writeTokenEnv: 'W' });
    s.client.pr(7, 'abc');
    const r = await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.equal(r.state, 'pending');
    assert.deepEqual(s.client.merges, []);
  });

  it('does not re-post an unchanged check, but re-posts one older than 7 days', async () => {
    const s = await setup({}, { tierOn: false });
    s.client.pr(7, 'abc');
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.equal(s.client.posted.length, 1);
    s.tick(8 * 24 * 3600_000);
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.equal(s.client.posted.length, 2);
  });
});

describe('enforcer: reviews style', () => {
  it('arms auto-merge with the head sha and never merges itself', async () => {
    const s = await setup({ enforce: { style: 'reviews', ciChecks: ['test'] } });
    s.client.rules.requiredReviews = 1;
    s.client.pr(7, 'abc');
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.deepEqual(s.client.armed, [{ nodeId: 'PR_7', method: 'squash', oid: 'abc' }]);
    assert.deepEqual(s.client.merges, []);
    assert.ok((await s.types()).includes('enforce.auto_merge_enabled'));
  });
});

describe('enforcer: kill switch and merge queue groups', () => {
  it('kill switch disarms auto-merge, dequeues, and makes the check wait', async () => {
    const s = await setup({ enforce: { style: 'reviews', ciChecks: ['test'] } });
    s.client.rules.requiredReviews = 1;
    s.client.pr(7, 'abc');
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    await s.state.setKill('web', true, 'me');
    assert.deepEqual(await s.enforcer.sweep(s.p), [7]);
    assert.deepEqual(s.client.disarmed, ['PR_7']);
    assert.equal((await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx)).state, 'pending');
    assert.equal(s.client.armed.length, 1, 'not re-armed while killed');

    const q = await setup();
    q.client.rules.mergeQueue = true;
    q.client.pr(8, 'def');
    await q.enforcer.act(q.p, decision(8, 'def'), q.ctx);
    await q.state.setKill('*', true, 'ops');
    await q.enforcer.sweep(q.p);
    assert.deepEqual(q.client.dequeued, ['PR_8']);
  });

  it('a tier switched off disarms what it armed', async () => {
    const s = await setup({ enforce: { style: 'reviews', ciChecks: ['test'] } });
    s.client.rules.requiredReviews = 1;
    s.client.pr(7, 'abc');
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    await s.state.setTier('web', 'low', false, 'me');
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.deepEqual(s.client.disarmed, ['PR_7']);
  });

  it('group check passes only when every PR in the group still passes at its head and group CI is green', async () => {
    const s = await setup();
    s.client.rules.mergeQueue = true;
    s.client.pr(7, 'a7');
    s.client.pr(8, 'a8');
    await s.enforcer.act(s.p, decision(7, 'a7'), s.ctx);
    await s.enforcer.act(s.p, decision(8, 'a8'), s.ctx);
    s.client.runs.set('grp', [{ name: 'test', status: 'completed', conclusion: 'success', id: 3 }]);
    assert.equal((await s.enforcer.group(s.p, 'grp', [{ pr: 7, headSha: 'a7' }, { pr: 8, headSha: 'a8' }], 'main')).state, 'success');
    assert.equal((await s.enforcer.group(s.p, 'grp', [{ pr: 7, headSha: 'a7' }, { pr: 8, headSha: 'pushed' }], 'main')).state, 'failure');
    s.client.runs.set('grp2', []);
    assert.equal((await s.enforcer.group(s.p, 'grp2', [{ pr: 7, headSha: 'a7' }], 'main')).state, 'pending');
    await s.state.setKill('web', true, 'me');
    assert.equal((await s.enforcer.group(s.p, 'grp', [{ pr: 7, headSha: 'a7' }], 'main')).state, 'failure', 'an auto-passed PR may not land while killed');
    assert.equal(s.client.posted.at(-1)!.sha, 'grp');
  });

  it('with no CI listed, a queued PR a person approved passes its group unless a group check fails or runs', async () => {
    const s = await setup({ enforce: { ciChecks: [] } });
    s.client.rules.mergeQueue = true;
    s.client.pr(7, 'a7');
    await s.state.setApproval('web', 7, { sha: 'a7', by: 'me@example.com', at: 'now' });
    await s.enforcer.act(s.p, decision(7, 'a7', 'needs_human'), s.ctx);
    assert.deepEqual(s.client.enqueued, ['PR_7']);
    const group = async () => (await s.enforcer.group(s.p, 'grp', [{ pr: 7, headSha: 'a7' }], 'main')).state;
    s.client.runs.set('grp', []);
    assert.equal(await group(), 'success');
    s.client.runs.set('grp', [{ name: 'test', status: 'in_progress', id: 1 }]);
    assert.equal(await group(), 'pending');
    s.client.runs.set('grp', [{ name: 'test', status: 'completed', conclusion: 'failure', id: 2 }]);
    assert.equal(await group(), 'failure');
  });

  it('group check fails a PR that passed without a person once its tier is off, or when the rules stop matching', async () => {
    const s = await setup();
    s.client.rules.mergeQueue = true;
    s.client.pr(7, 'a7');
    await s.enforcer.act(s.p, decision(7, 'a7'), s.ctx);
    s.client.runs.set('grp', [{ name: 'test', status: 'completed', conclusion: 'success', id: 3 }]);
    assert.equal((await s.enforcer.group(s.p, 'grp', [{ pr: 7, headSha: 'a7' }], 'main')).state, 'success');
    await s.state.setTier('web', 'low', false, 'me');
    const off = await s.enforcer.group(s.p, 'grp', [{ pr: 7, headSha: 'a7' }], 'main');
    assert.equal(off.state, 'failure');
    assert.match(off.summary, /low tier is no longer switched on/);
    await s.state.setTier('web', 'low', true, 'me', { graduates: true });
    s.client.rules.requiredReviews = 1;
    s.enforcer.forget('web');
    const rules = await s.enforcer.group(s.p, 'grp', [{ pr: 7, headSha: 'a7' }], 'main');
    assert.equal(rules.state, 'failure');
    assert.match(rules.title, /branch rules/);
  });
});

describe('enforcer: review follow-ups', () => {
  it('a disarm GitHub refuses is kept and retried, and given up after 5 tries', async () => {
    const s = await setup({ enforce: { style: 'reviews', ciChecks: ['test'] } });
    s.client.rules.requiredReviews = 1;
    s.client.pr(7, 'abc');
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    await s.state.setKill('web', true, 'me');
    s.client.failDisarm = 1;
    await s.enforcer.sweep(s.p);
    assert.ok((await s.types()).includes('enforce.disarm_failed'));
    assert.ok(await s.state.cursor('enforce:armed:web:7'), 'still armed, so it is retried');
    await s.enforcer.sweep(s.p);
    assert.deepEqual(s.client.disarmed, ['PR_7']);
    assert.equal(await s.state.cursor('enforce:armed:web:7'), null);

    s.client.pr(8, 'def');
    await s.state.setKill('web', false, 'me');
    await s.enforcer.act(s.p, decision(8, 'def'), s.ctx);
    await s.state.setKill('web', true, 'me');
    s.client.failDisarm = 10;
    for (let i = 0; i < 5; i++) await s.enforcer.sweep(s.p);
    assert.equal(await s.state.cursor('enforce:armed:web:8'), null, 'given up after 5 tries');
    assert.ok((await s.types()).includes('enforce.disarm_gave_up'));
  });

  it('reviews style never counts a PR as merged without a person (a person approves first)', async () => {
    const s = await setup({ enforce: { style: 'reviews', ciChecks: ['test'] } });
    s.client.rules.requiredReviews = 1;
    s.client.pr(7, 'abc');
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.equal(s.client.armed.length, 1);
    assert.equal((await s.state.autoMerged('web')).has(7), false);
  });

  it('a queued PR that is taken out of the queue is no longer counted as merged without a person', async () => {
    const s = await setup();
    s.client.rules.mergeQueue = true;
    s.client.pr(8, 'def');
    await s.enforcer.act(s.p, decision(8, 'def'), s.ctx);
    assert.ok((await s.state.autoMerged('web')).has(8));
    await s.state.setTier('web', 'low', false, 'me');
    await s.enforcer.act(s.p, decision(8, 'def'), s.ctx);
    assert.deepEqual(s.client.dequeued, ['PR_8']);
    assert.equal((await s.state.autoMerged('web')).has(8), false);
  });

  it('CI pinned to an app in the branch rules only counts runs from that app', async () => {
    const s = await setup();
    s.client.rules.requiredChecks.push({ context: 'test', appId: 15368 });
    s.client.pr(7, 'abc');
    s.client.runs.set('abc', [{ name: 'test', status: 'completed', conclusion: 'success', id: 1, appId: 999 }]);
    const r = await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.equal(r.state, 'pending');
    assert.deepEqual(s.client.merges, []);
    s.enforcer.forget('web');
    s.client.runs.set('abc', [{ name: 'test', status: 'completed', conclusion: 'success', id: 2, appId: 15368 }]);
    assert.equal((await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx)).state, 'success');
  });

  it('with a token, a check someone else overwrote is posted again', async () => {
    const s = await setup({ enforce: { identity: 'token', tokenEnv: 'T', ciChecks: ['test'] } }, { tierOn: false });
    s.client.pr(7, 'abc');
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.equal(s.client.posted.length, 1);
    s.client.stats.set('abc', [{ context: 'masna/gate', state: 'pending' }]);
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.equal(s.client.posted.length, 1, 'ours is still there: nothing to do');
    s.client.stats.set('abc', [{ context: 'masna/gate', state: 'success' }, { context: 'masna/gate', state: 'pending' }]);
    await s.enforcer.act(s.p, decision(7, 'abc'), s.ctx);
    assert.equal(s.client.posted.length, 2, 'a forged success is replaced');
  });
});

describe('enforcer: verified reverts', () => {
  it('a verified revert is merged and not counted as auto-merged', async () => {
    const s = await setup({}, { tierOn: false, verified: new Set(['12@r7']) });
    s.client.pr(12, 'r7');
    const r = await s.enforcer.act(s.p, decision(12, 'r7', 'needs_human'), s.ctx);
    assert.equal(r.state, 'success');
    assert.match(r.title, /verified revert/);
    assert.deepEqual(s.client.merges, [{ pr: 12, sha: 'r7', method: 'squash' }]);
    assert.equal((await s.state.autoMerged('web')).has(12), false, 'a revert is never itself watched for reverting');
  });

  it('a factory revert left to people is never merged through its tier', async () => {
    const s = await setup({}, { tierOn: true, held: new Set([12]) });
    s.client.pr(12, 'r7');
    const r = await s.enforcer.act(s.p, decision(12, 'r7', 'would_auto_merge'), s.ctx);
    assert.equal(r.state, 'pending');
    assert.match(r.summary, /revert .*person/i);
    assert.deepEqual(s.client.merges, []);
  });

  it('a revert whose head moved is not verified', async () => {
    const s = await setup({}, { tierOn: false, verified: new Set(['12@r7']) });
    s.client.pr(12, 'pushed-by-someone');
    const r = await s.enforcer.act(s.p, decision(12, 'pushed-by-someone', 'needs_human'), s.ctx);
    assert.equal(r.state, 'pending');
    assert.deepEqual(s.client.merges, []);
  });

  it('a merge group accepts a verified revert even with every tier off', async () => {
    const s = await setup({}, { tierOn: false, verified: new Set(['12@r7']) });
    s.client.rules.mergeQueue = true;
    s.client.pr(12, 'r7');
    await s.enforcer.act(s.p, decision(12, 'r7', 'needs_human'), s.ctx);
    assert.deepEqual(s.client.enqueued, ['PR_12']);
    assert.equal((await s.state.autoMerged('web')).has(12), false);
    s.client.runs.set('grp', [{ name: 'test', status: 'completed', conclusion: 'success', id: 3 }]);
    assert.equal((await s.enforcer.group(s.p, 'grp', [{ pr: 12, headSha: 'r7' }], 'main')).state, 'success');
    await s.state.setKill('web', true, 'me');
    assert.equal((await s.enforcer.group(s.p, 'grp', [{ pr: 12, headSha: 'r7' }], 'main')).state, 'failure', 'never while killed');
  });
});

describe('enforcer: approve and merge from the dashboard', () => {
  it('merges a needs-human PR the person approved at its head, and not after a new push', async () => {
    const s = await setup();
    s.client.pr(7, 'abc');
    await s.state.setApproval('web', 7, { sha: 'abc', by: 'me@example.com', at: 'now' });
    const r = await s.enforcer.act(s.p, decision(7, 'abc', 'needs_human'), s.ctx);
    assert.equal(r.state, 'success');
    assert.match(r.title, /approved by me in the dashboard/);
    assert.deepEqual(s.client.merges, [{ pr: 7, sha: 'abc', method: 'squash' }]);
    const merged = (await s.ledger.events({ project: 'web' })).find((e) => e.type === 'enforce.merged')!;
    assert.equal((merged.payload as { approved_by?: string }).approved_by, 'me@example.com');
    assert.ok(!(await s.state.autoMerged('web')).has(7), 'a person approved it: not merged without a person');

    s.client.pr(8, 'new');
    await s.state.setApproval('web', 8, { sha: 'old', by: 'me@example.com', at: 'now' });
    assert.equal((await s.enforcer.act(s.p, decision(8, 'new', 'needs_human'), s.ctx)).state, 'pending');
    assert.equal(s.client.merges.length, 1);
  });

  it('never merges an approved PR while CI is red or changes are requested', async () => {
    const s = await setup();
    s.client.pr(7, 'abc');
    s.client.runs.set('abc', [{ name: 'test', status: 'completed', conclusion: 'failure', id: 1 }]);
    await s.state.setApproval('web', 7, { sha: 'abc', by: 'me@example.com', at: 'now' });
    assert.equal((await s.enforcer.act(s.p, decision(7, 'abc', 'needs_human'), s.ctx)).state, 'failure');
    s.client.pr(9, 'def');
    s.client.reviewList.set(9, [{ user: 'ann', state: 'CHANGES_REQUESTED', commitId: 'def', submittedAt: '1' }]);
    await s.state.setApproval('web', 9, { sha: 'def', by: 'me@example.com', at: 'now' });
    assert.equal((await s.enforcer.act(s.p, decision(9, 'def', 'needs_human'), s.ctx)).state, 'pending');
    assert.deepEqual(s.client.merges, []);
  });

  it('fills an owner group only when the approver is that person in the policy', async () => {
    const s = await setup();
    const ctx = { ...s.ctx, policy: parsePolicy('version: 1\npeople:\n  sara: { github: sara, linear: sara@example.com }\napprovals:\n  - paths: ["src/billing/**"]\n    approvers: [sara]\n') };
    s.client.pr(7, 'abc');
    const d = decision(7, 'abc', 'needs_human', [file('src/billing/charge.ts')]);
    await s.state.setApproval('web', 7, { sha: 'abc', by: 'me@example.com', at: 'now' });
    assert.match((await s.enforcer.act(s.p, d, ctx)).title, /needs approval from sara/);
    await s.state.setApproval('web', 7, { sha: 'abc', by: 'Sara@example.com', at: 'now' });
    assert.equal((await s.enforcer.act(s.p, d, ctx)).state, 'success');
    assert.equal(s.client.merges.length, 1);
  });
});
