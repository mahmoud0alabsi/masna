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
  host.files.set('main:.masna/policy.yml', examplePolicyText);
  const client = new FakeEnforceClient();
  const p = project('web', { mode: 'enforce', enforce: { ciChecks: ['test'] }, ...over });
  const cfg: FactoryConfig = { home: '/tmp/x', deployment: 'individual', projects: [p] };
  const reverted: any[] = [];
  const revertWorkspace = { revert: async (x: any) => { reverted.push(x); return { ok: true as const, sha: 'r7' }; } };
  const svc = new FactoryService(cfg, ledger, { hostFor: () => host, enforceClientFor: () => client, log: () => {}, tasks: null, revertWorkspace });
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
  /** Runs a job now even if it is queued for later (the revert watch re-queues itself with a delay). */
  const runNow = async (kind: 'revert', pr: number) => {
    await svc.runJob({ id: 0, project: 'web', prNumber: pr, kind, reason: 'test', status: 'running', attempts: 1, runAfter: '', lastError: null });
  };
  return { ledger, host, client, p, svc, addPr, jobs, runQueued, runNow, reverted };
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

  it('in enforce mode someone else\'s PR gets a check that needs a person, and is never merged', async () => {
    const s = await setup();
    (s.svc as any).cfg.githubLogin = 'me-dev';
    await s.svc.enforce!.state.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    s.host.prs.get(7)!.author = 'alice';
    const d = await s.svc.judge(s.p, 7);
    assert.equal(d!.verdict, 'needs_human');
    assert.equal(s.client.posted[0].result.state, 'pending');
    assert.deepEqual(s.client.merges, []);
    assert.deepEqual(await s.ledger.latestDecisions('web'), [], 'nothing is recorded for it');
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

  const gates = async (s: Awaited<ReturnType<typeof setup>>) => (await s.ledger.recentJobs(100)).filter((j) => j.kind === 'gate' && j.status === 'queued');
  const dueNow = (j: { runAfter: string }) => Date.parse(j.runAfter) <= Date.now();

  it('decides as soon as CI finishes, not at the next recheck', async () => {
    const s = await setup();
    await s.svc.enforce!.state.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    s.host.prs.get(7)!.checks = 'pending';
    s.host.checks.set('abc', [{ name: 'test', state: 'pending' }]);
    assert.equal((await s.svc.judge(s.p, 7))!.verdict, 'pending');
    await s.svc.watchCi();
    assert.ok(!(await gates(s)).some(dueNow), 'still running: nothing to do');
    s.host.checks.set('abc', [{ name: 'test', state: 'success' }]);
    await s.svc.watchCi();
    const [job] = await gates(s);
    assert.ok(dueNow(job), 'the delayed recheck runs now');
    await s.ledger.completeJob(job.id);
    await s.svc.watchCi();
    assert.deepEqual(await gates(s), [], 'asked once for the same result');
  });

  it('decides as soon as the listed CI check reports', async () => {
    const s = await setup();
    await s.svc.enforce!.state.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    s.client.runs.set('abc', []);
    await s.svc.judge(s.p, 7);
    await s.svc.watchCi();
    assert.ok(!(await gates(s)).some(dueNow));
    s.client.runs.set('abc', [{ name: 'test', status: 'completed', conclusion: 'success', id: 1 }]);
    await s.svc.watchCi();
    assert.ok((await gates(s)).some(dueNow));
  });

  it('looks again when CI finishes on a PR that already needs a person', async () => {
    const s = await setup();
    s.addPr(7, 'abc', '.github/workflows/ci.yml');
    s.host.prs.get(7)!.checks = 'pending';
    s.host.checks.set('abc', [{ name: 'test', state: 'pending' }]);
    assert.equal((await s.svc.judge(s.p, 7))!.verdict, 'needs_human');
    await s.svc.watchCi();
    assert.ok(!(await gates(s)).some(dueNow), 'still running: nothing to do');
    // Masna's own check stays pending until a person approves, and must not count as CI still running.
    s.host.checks.set('abc', [{ name: 'test', state: 'success' }, { name: 'masna/gate', state: 'pending' }]);
    await s.svc.watchCi();
    assert.ok((await gates(s)).some(dueNow));
  });

  it('records a merge right away, without waiting for the next poll', async () => {
    const s = await setup();
    await s.svc.enforce!.state.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    await s.svc.judge(s.p, 7);
    assert.deepEqual((await s.jobs()).filter((j) => j.startsWith('outcome')), ['outcome:7:merged by Masna']);
    // GitHub already shows this PR merged; its list of merged PRs has not caught up.
    Object.assign(s.host.prs.get(7)!, { state: 'merged', mergedAt: '2026-12-11T01:00:00Z' });
    await s.runQueued();
    const o = (await s.ledger.outcomes('web')).get('web#7')!;
    assert.equal(o.state, 'merged');
    assert.equal(o.mergedAt, '2026-12-11T01:00:00Z');
  });

  it('retries a refused merge a few times, then stops and keeps the reason', async () => {
    const s = await setup();
    const st = s.svc.enforce!.state;
    await st.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    s.client.refuseMerge = Array(10).fill('Base branch was modified.');
    const retries = async () => (await s.ledger.recentJobs(100)).filter((j) => j.status === 'queued' && j.reason === 'retry: merge refused');
    for (let attempt = 1; attempt <= 3; attempt++) {
      await s.svc.judge(s.p, 7);
      const [job] = await retries();
      assert.ok(Date.parse(job.runAfter) > Date.now(), 'waits before trying again');
      assert.deepEqual(await st.refusal('web', 7), { sha: 'abc', message: 'Base branch was modified.', tries: attempt, retrying: true });
      await s.ledger.completeJob(job.id);
    }
    await s.svc.judge(s.p, 7);
    assert.deepEqual(await retries(), []);
    assert.equal((await st.refusal('web', 7))!.retrying, false);
    assert.equal((await st.autoMerged('web')).size, 0);
  });

  it('a retry that merges clears the reason', async () => {
    const s = await setup();
    const st = s.svc.enforce!.state;
    await st.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    s.client.refuseMerge = ['Base branch was modified.'];
    await s.svc.judge(s.p, 7);
    await s.svc.judge(s.p, 7);
    assert.deepEqual(s.client.merges.map((m) => m.pr), [7]);
    assert.equal(await st.refusal('web', 7), null);
  });

  it('drops the reason once the check itself holds the PR', async () => {
    const s = await setup();
    const st = s.svc.enforce!.state;
    await st.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    s.client.refuseMerge = ['Base branch was modified.'];
    await s.svc.judge(s.p, 7);
    await st.setKill('web', true, 'me');
    await s.svc.judge(s.p, 7);
    assert.equal(await st.refusal('web', 7), null);
  });

  it('does not try to merge a PR that is already closed on GitHub', async () => {
    const s = await setup();
    await s.svc.enforce!.state.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    s.client.prs.get(7)!.closed = true;
    await s.svc.judge(s.p, 7);
    assert.deepEqual(s.client.merges, []);
    assert.equal(await s.svc.enforce!.state.refusal('web', 7), null);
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

  it('watches a PR it merged alone for a week, every 15 minutes, not on every poll', async () => {
    const s = await setup();
    const st = s.svc.enforce!.state;
    await st.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    s.addPr(9, 'def');
    await s.svc.judge(s.p, 7);
    await s.svc.judge(s.p, 9);
    await s.runQueued();
    const recent = new Date(Date.now() - 3600_000).toISOString();
    const old = new Date(Date.now() - 8 * 24 * 3600_000).toISOString();
    s.host.prs.get(7)!.state = 'merged';
    s.host.prs.get(9)!.state = 'merged';
    s.host.merged = [
      { number: 7, title: 'PR 7', state: 'merged', mergedAt: recent },
      { number: 9, title: 'PR 9', state: 'merged', mergedAt: old },
    ];
    const watches = async () => (await s.ledger.recentJobs(200)).filter((j) => j.reason === 'poll: watch auto-merged').map((j) => j.prNumber);
    assert.deepEqual([...(await st.autoMerged('web'))].sort(), [7, 9]);
    for (let i = 0; i < 4; i++) {
      await s.svc.poll();
      await s.runQueued();
    }
    assert.deepEqual(await watches(), [7], 'once in 15 minutes, and never for a PR merged over a week ago');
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
    const own = await handleWebhook({ event: 'check_run', payload: { action: 'completed', repository, check_run: { name: 'masna/gate', app: { id: 42 }, pull_requests: [{ number: 7 }] } }, projects: [p], ledger });
    assert.equal(own.queued, 0);
    const suite = await handleWebhook({ event: 'check_suite', payload: { action: 'completed', repository, check_suite: { app: { id: 42 }, pull_requests: [{ number: 7 }] } }, projects: [p], ledger, env: { MASNA_APP_ID: '42' } });
    assert.equal(suite.queued, 0);
    await ledger.recordDecision({ project: 'web', prNumber: 7, headSha: 'abc', baseSha: 'b', policyHash: 'h', policySource: 's', mode: 'enforce', deterministicTier: 'low', finalTier: 'low', verdict: 'needs_human', reasons: [], tripwires: [], facts: pr([], { number: 7, headSha: 'abc' }) });
    const status = await handleWebhook({ event: 'status', payload: { state: 'success', sha: 'abc', context: 'masna/gate', repository }, projects: [p], ledger });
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

  it('with a token identity, a masna/gate status from anyone re-judges (the check may be forged)', async () => {
    const ledger = await ledgerP();
    const tp = project('web', { mode: 'enforce', enforce: { identity: 'token', tokenEnv: 'T', ciChecks: ['test'] } });
    await ledger.recordDecision({ project: 'web', prNumber: 7, headSha: 'abc', baseSha: 'b', policyHash: 'h', policySource: 's', mode: 'enforce', deterministicTier: 'low', finalTier: 'low', verdict: 'needs_human', reasons: [], tripwires: [], facts: pr([], { number: 7, headSha: 'abc' }) });
    const r = await handleWebhook({ event: 'status', payload: { state: 'success', sha: 'abc', context: 'masna/gate', repository }, projects: [tp], ledger });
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

describe('service: post-merge watch', () => {
  const FACTORY = 'masna[bot]';
  /** PR 7 merged as m7 (on b7); `test` passed on b7 and failed on m7 in GitHub Actions run 77. */
  const breakMain = (s: Awaited<ReturnType<typeof setup>>, mergedBy = FACTORY) => {
    s.host.prs.get(7)!.state = 'merged';
    s.host.merged = [{ number: 7, title: 'PR 7', state: 'merged', mergedAt: new Date().toISOString() }];
    s.client.merged(7, { mergeSha: 'm7', mergedBy, mergedAt: new Date().toISOString() });
    s.client.parents.set('m7', ['b7']);
    s.client.runs.set('b7', [{ name: 'test', status: 'completed', conclusion: 'success', id: 1 }]);
    s.client.runs.set('m7', [{ name: 'test', status: 'completed', conclusion: 'failure', id: 5, detailsUrl: 'https://github.com/acme/web/actions/runs/77/job/1' }]);
    s.client.tips.set('main', 'm7');
    s.client.rerunnable.add(77);
  };

  it('a merged judged PR starts a watch and a revert job', async () => {
    const s = await setup();
    s.addPr(7, 'abc');
    await s.svc.judge(s.p, 7);
    breakMain(s, 'ann');
    await s.ledger.enqueue('web', 7, 'outcome', 'test');
    const job = await s.ledger.claimNext();
    await s.svc.runJob(job!);
    assert.ok((await s.jobs()).includes('revert:7:revert: started'));
    assert.equal((await s.svc.reverts!.store.get('web', 7))!.status, 'watching');
  });

  it('a project without its enforce credentials is not watched', async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const host = new FakeHost();
    host.files.set('main:.masna/policy.yml', examplePolicyText);
    const p = project('web', { mode: 'advisory', enforce: { ciChecks: ['test'] } });
    const svc = new FactoryService({ home: '/tmp/x', deployment: 'individual', projects: [p] }, ledger, { hostFor: () => host, log: () => {}, tasks: null, env: {} });
    host.prs.set(7, pr([file('docs/a.md')], { number: 7, headSha: 'abc', state: 'merged' }));
    host.merged = [{ number: 7, title: 'PR 7', state: 'merged', mergedAt: new Date().toISOString() }];
    await svc.judge(p, 7);
    await ledger.enqueue('web', 7, 'outcome', 'test');
    await svc.runJob((await ledger.claimNext())!);
    assert.equal((await ledger.recentJobs(10)).some((j) => j.kind === 'revert'), false);
  });

  it('a failing check on the merge commit, or any check on the default branch, queues the watch from the webhook', async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const { RevertStore } = await import('../src/revert/store.ts');
    await new RevertStore(ledger.db).start({ project: 'web', pr: 7, title: 'PR 7', mergeSha: 'm7', beforeSha: 'b7', mergedAt: new Date().toISOString(), auto: true });
    const p = project('web', { mode: 'enforce' });
    const repository = { full_name: 'acme/web', default_branch: 'main' };
    const r = await handleWebhook({ event: 'check_run', payload: { action: 'completed', repository, check_run: { name: 'test', head_sha: 'm7', app: { id: 1 }, pull_requests: [], check_suite: { head_branch: 'main' } } }, projects: [p], ledger });
    assert.equal(r.queued, 1);
    assert.deepEqual((await ledger.recentJobs(5)).map((j) => `${j.kind}:${j.prNumber}`), ['revert:7']);
    const ledger2 = await Ledger.open(new SqliteDb(':memory:'));
    await new RevertStore(ledger2.db).start({ project: 'web', pr: 7, title: 'PR 7', mergeSha: 'm7', beforeSha: 'b7', mergedAt: new Date().toISOString(), auto: true });
    const st = await handleWebhook({ event: 'status', payload: { state: 'failure', sha: 'later', context: 'ci', branches: [{ name: 'main' }], repository }, projects: [p], ledger: ledger2 });
    assert.equal(st.queued, 1, 'a later commit on main may confirm or fix it');
    const other = await handleWebhook({ event: 'status', payload: { state: 'failure', sha: 'x', context: 'ci', branches: [{ name: 'feature' }], repository }, projects: [p], ledger: await Ledger.open(new SqliteDb(':memory:')) });
    assert.equal(other.queued, 0);
  });

  it('poll resumes open watches', async () => {
    const s = await setup();
    await s.svc.reverts!.store.start({ project: 'web', pr: 7, title: 'PR 7', mergeSha: 'm7', beforeSha: 'b7', mergedAt: new Date().toISOString(), auto: true });
    await s.svc.reverts!.store.start({ project: 'web', pr: 8, title: 'PR 8', mergeSha: 'm8', beforeSha: 'b8', mergedAt: new Date().toISOString(), auto: true });
    await s.svc.reverts!.store.update('web', 8, { status: 'clean' });
    await s.svc.poll();
    const queued = await s.jobs();
    assert.ok(queued.includes('revert:7:poll: watch'));
    assert.ok(!queued.some((j) => j.startsWith('revert:8')));
  });

  it('a broken auto-merged PR ends with a merged revert and the tier needing a person', async () => {
    const s = await setup();
    const st = s.svc.enforce!.state;
    await st.setTier('web', 'low', true, 'me', { graduates: true });
    s.addPr(7, 'abc');
    await s.svc.judge(s.p, 7);
    assert.ok((await st.autoMerged('web')).has(7), 'the factory merged #7 alone');
    breakMain(s);

    await s.ledger.enqueue('web', 7, 'outcome', 'merged');
    await s.runQueued(); // outcome → watch → re-run requested
    assert.deepEqual(s.client.reruns, [77]);
    s.client.runs.get('m7')!.push({ name: 'test', status: 'completed', conclusion: 'failure', id: 9 });
    await s.runNow('revert', 7); // confirmed → revert opened, gate queued
    const w = (await s.svc.reverts!.store.get('web', 7))!;
    assert.equal(w.status, 'revert_open');
    assert.equal(s.reverted[0].branch, 'masna/revert-7');
    assert.equal((await st.tiersOn('web')).size, 0, 'tier needs a person while main is red');

    // The gate judges the revert PR; the enforcer merges it as a verified revert.
    const n = w.revertPr!;
    s.host.prs.set(n, pr([file('docs/guide.md')], { number: n, headSha: 'r7', title: 'Revert "PR 7"', author: FACTORY, authorIsBot: true }));
    s.client.pr(n, 'r7');
    await s.runQueued();
    assert.ok(s.client.merges.some((m) => m.pr === n && m.sha === 'r7'), 'the factory merged its own revert');
    assert.equal((await st.autoMerged('web')).has(n), false);

    s.client.pulls.get(n)!.state = 'merged';
    await s.runNow('revert', 7);
    assert.equal((await s.svc.reverts!.store.get('web', 7))!.status, 'reverted');
    assert.equal((await st.dropBacks('web'))[0].pr, 7);
  });
});

