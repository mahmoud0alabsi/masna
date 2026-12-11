import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FactoryConfig, ProjectConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { FactoryService } from '../src/service.ts';
import { handleWebhook } from '../src/webhook.ts';
import { FakeEnforceClient } from './fakes.ts';
import { examplePolicyText, FakeHost, file, pr, project } from './helpers.ts';

async function setup(over: Partial<ProjectConfig> = {}) {
  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const host = new FakeHost();
  host.files.set('main:.factory/policy.yml', examplePolicyText);
  const client = new FakeEnforceClient();
  const p = project('web', { mode: 'enforce', enforce: { ciChecks: ['test'] }, ...over });
  const cfg: FactoryConfig = { home: '/tmp/x', deployment: 'individual', projects: [p] };
  const svc = new FactoryService(cfg, ledger, { hostFor: () => host, enforceClientFor: () => client, log: () => {}, tasks: null });
  const addPr = (n: number, head: string, path = 'docs/guide.md') => {
    host.prs.set(n, pr([file(path)], { number: n, headSha: head, title: `PR ${n}` }));
    client.pr(n, head);
  };
  const jobs = async () => (await ledger.recentJobs(100)).filter((j) => j.status === 'queued').map((j) => `${j.kind}:${j.prNumber}:${j.reason}`);
  const runQueued = async () => {
    for (let j = await ledger.claimNext(); j; j = await ledger.claimNext()) {
      await svc.runJob(j);
      await ledger.completeJob(j.id);
    }
  };
  return { ledger, host, client, p, svc, addPr, jobs, runQueued };
}

describe('service: enforce mode', () => {
  it('enforce mode acts on each decision', async () => {
    const s = await setup();
    await s.svc.enforce!.state.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    await s.svc.judge(s.p, 7);
    assert.equal(s.client.posted[0].result.state, 'success');
    assert.deepEqual(s.client.merges.map((m) => m.pr), [7]);
  });

  it('a project that left enforce still gets an approval-only check while the rule requires it', async () => {
    const s = await setup({ mode: 'observe' });
    await s.svc.enforce!.state.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    await s.svc.judge(s.p, 7);
    assert.equal(s.client.posted[0].result.state, 'pending');
    assert.deepEqual(s.client.merges, []);
    s.client.rules.requiredChecks = [];
    const t = await setup({ mode: 'observe' });
    t.client.rules.requiredChecks = [];
    t.addPr(7, 'abc');
    await t.svc.judge(t.p, 7);
    assert.deepEqual(t.client.posted, [], 'nothing posted once the rule is gone');
  });

  it('a kill switch flip queues one sweep and re-judges open PRs', async () => {
    const s = await setup();
    s.addPr(7, 'abc');
    await s.svc.poll();
    await s.runQueued();
    await s.svc.enforce!.state.setKill('web', true, 'me');
    await s.svc.poll();
    const q = await s.jobs();
    assert.ok(q.includes('enforce:0:poll: enforcement changed'), q.join());
    assert.ok(q.some((j) => j.startsWith('gate:7:')));
    await s.runQueued();
    await s.svc.poll();
    assert.ok(!(await s.jobs()).some((j) => j.startsWith('enforce:0')), 'only once per change');
  });

  it('a reverted auto-merged PR drops its tier back and comments', async () => {
    const s = await setup();
    const st = s.svc.enforce!.state;
    await st.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    await s.svc.judge(s.p, 7);
    assert.ok((await st.autoMerged('web')).has(7));
    s.host.prs.get(7)!.state = 'merged';
    s.host.merged = [
      { number: 8, title: 'Revert "PR 7"', state: 'merged', mergedAt: '2026-12-11T02:00:00Z', body: 'Reverts acme/web#7' },
      { number: 7, title: 'PR 7', state: 'merged', mergedAt: '2026-12-11T01:00:00Z' },
    ];
    await s.ledger.enqueue('web', 7, 'outcome', 'test');
    await s.runQueued();
    assert.equal((await st.tiersOn('web')).size, 0);
    assert.equal((await st.dropBacks('web'))[0].pr, 7);
    assert.match(s.client.comments[0].body, /reverted/);
  });

  it('a review left before the merge is not an objection, one after is', async () => {
    const s = await setup();
    const st = s.svc.enforce!.state;
    await st.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    await s.svc.judge(s.p, 7);
    s.host.prs.get(7)!.state = 'merged';
    s.host.merged = [{ number: 7, title: 'PR 7', state: 'merged', mergedAt: '2026-12-11T01:00:00Z' }];
    s.host.reviews.set(7, [{ user: 'ann', state: 'CHANGES_REQUESTED', submittedAt: '2026-12-11T00:30:00Z' }]);
    await s.ledger.enqueue('web', 7, 'outcome', 'test');
    await s.runQueued();
    assert.equal((await st.tiersOn('web')).size, 1);
    s.host.reviews.set(7, [{ user: 'ann', state: 'CHANGES_REQUESTED', submittedAt: '2026-12-11T03:00:00Z' }]);
    await s.ledger.enqueue('web', 7, 'outcome', 'test');
    await s.runQueued();
    assert.equal((await st.tiersOn('web')).size, 0);
  });

  it('merge queue groups found by polling are checked once', async () => {
    const s = await setup();
    await s.svc.enforce!.state.setTier('web', 'low', true, 'me', { graduates: true });
    s.client.rules.mergeQueue = true;
    s.addPr(7, 'abc');
    await s.svc.judge(s.p, 7);
    s.client.queue = [{ pr: 7, headSha: 'abc', groupSha: 'grp' }];
    s.client.runs.set('grp', [{ name: 'test', status: 'completed', conclusion: 'success', id: 9 }]);
    await s.svc.poll();
    await s.runQueued();
    assert.equal(s.client.posted.filter((x) => x.sha === 'grp').length, 1);
    assert.equal(s.client.posted.find((x) => x.sha === 'grp')!.result.state, 'success');
    await s.svc.poll();
    await s.runQueued();
    assert.equal(s.client.posted.filter((x) => x.sha === 'grp').length, 1);
  });
});

describe('service: review follow-ups', () => {
  it('kill switch changes are noticed without polling', async () => {
    const s = await setup();
    await s.svc.watchSwitches();
    await s.runQueued();
    await s.svc.enforce!.state.setKill('web', true, 'me');
    await s.svc.watchSwitches();
    assert.ok((await s.jobs()).includes('enforce:0:enforcement changed'));
  });

  it('a late change request from someone without write access, or a bot, does not drop the tier', async () => {
    const s = await setup();
    const st = s.svc.enforce!.state;
    await st.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    await s.svc.judge(s.p, 7);
    s.host.prs.get(7)!.state = 'merged';
    s.host.merged = [{ number: 7, title: 'PR 7', state: 'merged', mergedAt: '2026-12-11T01:00:00Z' }];
    s.host.reviews.set(7, [
      { user: 'zed', state: 'CHANGES_REQUESTED', submittedAt: '2026-12-11T03:00:00Z' },
      { user: 'renovate[bot]', state: 'CHANGES_REQUESTED', submittedAt: '2026-12-11T03:00:00Z' },
    ]);
    await s.ledger.enqueue('web', 7, 'outcome', 'test');
    await s.runQueued();
    assert.equal((await st.tiersOn('web')).size, 1);
  });
});

describe('service: merge-group jobs', () => {
  it('a group still waiting for CI is checked again later, not remembered as pending', async () => {
    const s = await setup();
    await s.svc.enforce!.state.setTier('web', 'low', true, 'me', { graduates: true });
    s.client.rules.mergeQueue = true;
    s.addPr(7, 'abc');
    await s.svc.judge(s.p, 7);
    s.client.queue = [{ pr: 7, headSha: 'abc', groupSha: 'grp' }];
    s.client.runs.set('grp', []);
    await s.ledger.enqueue('web', 7, 'enforce', 'group:grp');
    const j = (await s.ledger.claimNext())!;
    await s.svc.runJob(j);
    await s.ledger.completeJob(j.id);
    assert.equal(await s.svc.enforce!.state.cursor('enforce:group:web:grp'), null);
    assert.ok((await s.jobs()).includes('enforce:7:group:grp'), 'queued again');
  });

  it('a group that is not in the queue yet fails the job (retried) instead of checking one PR', async () => {
    const s = await setup();
    s.addPr(7, 'abc');
    await s.svc.judge(s.p, 7);
    s.client.queue = [];
    await s.ledger.enqueue('web', 7, 'enforce', 'group:grp');
    const j = (await s.ledger.claimNext())!;
    await assert.rejects(() => s.svc.runJob(j), /not in the merge queue/);
    assert.ok(!s.client.posted.some((x) => x.sha === 'grp'));
  });
});

describe('webhook: enforce events', () => {
  const ledgerP = () => Ledger.open(new SqliteDb(':memory:'));
  const p = project('web', { mode: 'enforce' });
  const repository = { full_name: 'acme/web', default_branch: 'main' };

  it("the factory's own check events do not queue a judgement", async () => {
    const ledger = await ledgerP();
    const own = await handleWebhook({ event: 'check_run', payload: { action: 'completed', repository, check_run: { name: 'software-factory/gate', app: { id: 42 }, pull_requests: [{ number: 7 }] } }, projects: [p], ledger });
    assert.equal(own.queued, 0);
    const suite = await handleWebhook({ event: 'check_suite', payload: { action: 'completed', repository, check_suite: { app: { id: 42 }, pull_requests: [{ number: 7 }] } }, projects: [p], ledger, env: { FACTORY_APP_ID: '42' } });
    assert.equal(suite.queued, 0);
    await ledger.recordDecision({ project: 'web', prNumber: 7, headSha: 'abc', baseSha: 'b', policyHash: 'h', policySource: 's', mode: 'enforce', deterministicTier: 'low', finalTier: 'low', verdict: 'needs_human', reasons: [], tripwires: [], facts: pr([], { number: 7, headSha: 'abc' }) });
    const status = await handleWebhook({ event: 'status', payload: { state: 'success', sha: 'abc', context: 'software-factory/gate', repository }, projects: [p], ledger });
    assert.equal(status.queued, 0);
    const ci = await handleWebhook({ event: 'check_run', payload: { action: 'completed', repository, check_run: { name: 'test', app: { id: 15368 }, pull_requests: [{ number: 7 }] } }, projects: [p], ledger });
    assert.equal(ci.queued, 1, 'real CI still triggers');
  });

  it('a review submitted, edited or dismissed re-judges the PR, so the check follows approvals', async () => {
    for (const action of ['submitted', 'edited', 'dismissed']) {
      const ledger = await ledgerP();
      const r = await handleWebhook({ event: 'pull_request_review', payload: { action, repository, pull_request: { number: 7 }, review: { state: 'approved' } }, projects: [p], ledger });
      const kinds = (await ledger.recentJobs(5)).map((j) => `${j.kind}:${j.prNumber}`).sort();
      assert.deepEqual(kinds, ['gate:7', 'outcome:7'], action);
      assert.equal(r.queued, 2);
    }
  });

  it('with a token identity, a software-factory/gate status from anyone re-judges (the check may be forged)', async () => {
    const ledger = await ledgerP();
    const tp = project('web', { mode: 'enforce', enforce: { identity: 'token', tokenEnv: 'T', ciChecks: ['test'] } });
    await ledger.recordDecision({ project: 'web', prNumber: 7, headSha: 'abc', baseSha: 'b', policyHash: 'h', policySource: 's', mode: 'enforce', deterministicTier: 'low', finalTier: 'low', verdict: 'needs_human', reasons: [], tripwires: [], facts: pr([], { number: 7, headSha: 'abc' }) });
    const r = await handleWebhook({ event: 'status', payload: { state: 'success', sha: 'abc', context: 'software-factory/gate', repository }, projects: [tp], ledger });
    assert.equal(r.queued, 1);
  });

  it('merge_group queues an enforce job for the PR at the head of the group', async () => {
    const ledger = await ledgerP();
    const r = await handleWebhook({ event: 'merge_group', payload: { action: 'checks_requested', repository, merge_group: { head_sha: 'grp', head_ref: 'refs/heads/gh-readonly-queue/main/pr-12-abc123' } }, projects: [p], ledger });
    assert.equal(r.queued, 1);
    const j = (await ledger.recentJobs(5))[0];
    assert.deepEqual([j.kind, j.prNumber, j.reason], ['enforce', 12, 'group:grp']);
  });
});
