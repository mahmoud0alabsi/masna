import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { Actions } from '../src/api/actions.ts';
import { projectSummaries, type ApiDeps } from '../src/api/views.ts';
import type { FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { parsePolicy } from '../src/policy.ts';
import { FactoryService } from '../src/service.ts';
import { findingKey } from '../src/tasks/asks.ts';
import { Pipeline } from '../src/tasks/pipeline.ts';
import { TaskStore } from '../src/tasks/store.ts';
import type { TaskSystem } from '../src/tasks/wiring.ts';
import { FakeEnforceClient } from './fakes.ts';
import { examplePolicyText, FakeHost, file, pr, project } from './helpers.ts';

function taskSystem(store: TaskStore, cfg: FactoryConfig): TaskSystem {
  const policy = parsePolicy('version: 1\n');
  const pipeline = new Pipeline({
    store, cfg,
    runnerFor: () => { throw new Error('no agents here'); },
    sandbox: { available: async () => false, run: async () => ({ code: 1, stdout: '', stderr: '', timedOut: false }) },
    workspace: { clone: async () => {}, reset: async () => {}, diff: async () => ({ files: [], patch: '' }), commitAll: async () => '', push: async () => {}, fetchBranch: async () => null, isAncestor: async () => true, resetTo: async () => {},
      head: async () => '', treeHash: async () => '', treeOf: async () => '', changedSince: async () => [], publish: async () => {} },
    writerFor: () => ({ createPullRequest: async () => ({ number: 1, url: '' }), updatePullRequest: async () => {}, setDraft: async () => {}, branchProtected: async () => true }),
    trackerFor: () => null,
    loadPolicy: async () => ({ policy, defaultBranch: 'main' }),
    enqueue: async () => {},
    log: () => {},
  } as any);
  return { store, pipeline, trackerFor: () => null };
}

describe('actions', () => {
  let store: TaskStore;
  let individual: FactoryService;
  let team: FactoryService;

  before(async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    store = new TaskStore(ledger);
    const host = new FakeHost();
    host.files.set('main:.masna/policy.yml', examplePolicyText);
    const cfg: FactoryConfig = {
      home: '/tmp', deployment: 'individual',
      projects: [project('web', { mode: 'enforce', enforce: { ciChecks: ['test'] }, pipeline: true }), project('nopipe', { mode: 'enforce', enforce: { ciChecks: ['test'] } })],
    };
    const deps = (c: FactoryConfig) => ({ hostFor: () => host, enforceClientFor: () => new FakeEnforceClient(), log: () => {}, tasks: taskSystem(store, c) });
    individual = new FactoryService(cfg, ledger, deps(cfg));
    const teamCfg: FactoryConfig = { ...cfg, deployment: 'team' };
    team = new FactoryService(teamCfg, ledger, deps(teamCfg));
    for (const s of [individual, team]) (s as any).drain = async () => {};
  });

  const inReview = async () => {
    const t = await store.create({ project: 'web', source: 'dashboard', title: 'T', body: 'b' });
    await store.transition(t.id, ['new'], 'planning', {}, { type: 't' });
    return (await store.transition(t.id, ['planning'], 'plan_review', { plan: '### Plan', planHash: `h${t.id}`, planFiles: ['a.ts'] }, { type: 't' }))!;
  };

  it('anonymous team dashboard: kill on allowed, kill off and tiers refused', async () => {
    const a = new Actions({ service: team, actor: null, passwordSet: false });
    assert.deepEqual(a.can(), { killOn: true, killOff: false, tiers: false, approve: false, merge: false, tasks: true, recheck: true, retryJobs: false, config: false });
    assert.equal((await a.kill('web', true)).status, 200);
    assert.equal((await team.enforce!.state.killed('web')).on, true);
    assert.equal((await a.kill('web', false)).status, 403);
    assert.equal((await a.tier('web', 'low', true, false)).status, 403);
    await new Actions({ service: individual, actor: 'me@example.com', passwordSet: false }).kill('web', false);
  });

  it('sync now says what the boards brought, or why they could not be read', async () => {
    const a = new Actions({ service: individual, actor: 'me@example.com', passwordSet: false });
    let answer = { boards: 1, created: 0, errors: [] as string[] };
    const asked: (string[] | undefined)[] = [];
    individual.syncBoards = async (ids?: string[]) => (asked.push(ids), answer);
    assert.deepEqual([(await a.sync()).note, asked], ['Up to date.', [undefined]]);
    answer = { boards: 1, created: 2, errors: [] };
    assert.equal((await a.sync('web')).note, '2 new tasks.');
    assert.deepEqual(asked[1], ['web']);
    answer = { boards: 1, created: 0, errors: ['web: GitHub board 401: Bad credentials'] };
    const failed = await a.sync('web');
    assert.deepEqual([failed.ok, failed.error], [false, 'web: GitHub board 401: Bad credentials']);
    assert.equal((await a.sync('gone')).status, 404);
  });

  it('a team dashboard with a password may switch tiers and the kill switch', () => {
    const a = new Actions({ service: team, actor: null, passwordSet: true });
    assert.deepEqual(a.can(), { killOn: true, killOff: true, tiers: true, approve: false, merge: false, tasks: true, recheck: true, retryJobs: true, config: false });
  });

  it('approve: refused in team mode, refused without MASNA_USER, binds to the plan hash', async () => {
    const t = await inReview();
    const teamActions = new Actions({ service: team, actor: null, passwordSet: true });
    const noActor = new Actions({ service: individual, actor: null, passwordSet: false });
    const me = new Actions({ service: individual, actor: 'me@example.com', passwordSet: false });
    assert.match((await teamActions.taskAction(t.id, 'approve', t.planHash!, '')).error!, /Linear/);
    assert.match((await noActor.taskAction(t.id, 'approve', t.planHash!, '')).error!, /MASNA_USER/);
    assert.equal((await me.taskAction(t.id, 'approve', 'stale-hash', '')).status, 403);
    assert.equal((await me.taskAction(t.id, 'approve', t.planHash!, '')).ok, true);
    assert.equal((await store.get(t.id))!.state, 'approved');
  });

  const withPr = async (findings = [{ severity: 'minor' as const, file: 'a.ts', message: 'A small thing.' }]) => {
    const t = await store.create({ project: 'web', source: 'dashboard', title: 'T', body: 'b' });
    return (await store.transition(t.id, ['new'], 'pr_open', { findings, prNumber: 100 + t.id, branch: `masna/${t.id}-t`, planFiles: ['a.ts'] }, { type: 't' }))!;
  };

  it('asking an agent for a fix, a note or a hint needs one known person, like approving a plan', async () => {
    const t = await withPr();
    const key = findingKey(t.findings[0]);
    const teamActions = new Actions({ service: team, actor: null, passwordSet: true });
    const noActor = new Actions({ service: individual, actor: null, passwordSet: false });
    for (const [what, body] of [['fix', { keys: [key] }], ['send-back', { note: 'x' }], ['hint', { note: 'x' }], ['dismiss', { key }], ['restore', { key }]] as const) {
      const a = await teamActions.taskAsk(t.id, what, body);
      assert.deepEqual([a.status, a.error], [403, 'The team dashboard cannot tell who you are yet, so it cannot take this from you.'], what);
      const b = await noActor.taskAsk(t.id, what, body);
      assert.equal(b.status, 403, what);
      assert.match(b.error!, /MASNA_USER/, what);
    }
    assert.equal((await store.get(t.id))!.state, 'pr_open');
    assert.equal((await new Actions({ service: individual, actor: 'me@example.com', passwordSet: false }).taskAsk(99999, 'fix', { keys: [key] })).status, 404);
  });

  it('a fix or a note that cannot start is refused with the reason, and nothing changes', async () => {
    const t = await withPr();
    const me = new Actions({ service: individual, actor: 'me@example.com', passwordSet: false });
    let changed = 0;
    me.onChange = () => changed++;
    assert.deepEqual([(await me.taskAsk(t.id, 'fix', {})).status, (await me.taskAsk(t.id, 'fix', { keys: 'x' })).error], [400, 'Pick a finding first.']);
    assert.deepEqual([(await me.taskAsk(t.id, 'send-back', { note: '   ' })).status, (await me.taskAsk(t.id, 'send-back', {})).error], [400, 'Write what should change first.']);
    // This factory has no Docker: the reason comes back as it is, for the page to show.
    const r = await me.taskAsk(t.id, 'send-back', { note: 'Use tabs.' });
    assert.deepEqual([r.ok, r.status, r.error], [false, 409, 'Docker is not running, and the agents work in it. Start Docker, then ask again.']);
    assert.equal((await me.taskAsk(t.id, 'fix', { keys: ['nope'] })).status, 409);
    const waiting = await inReview();
    assert.match((await me.taskAsk(waiting.id, 'fix', { keys: ['k'] })).error!, /only while its pull request is open/);
    assert.match((await me.taskAsk(waiting.id, 'hint', { note: 'x' })).error!, /Only a stuck task takes a hint/);
    assert.equal((await store.get(t.id))!.state, 'pr_open');
    assert.equal(changed, 0);
  });

  it('a finding is set aside and brought back by the person, and the stream is nudged', async () => {
    const t = await withPr();
    const key = findingKey(t.findings[0]);
    const me = new Actions({ service: individual, actor: 'me@example.com', passwordSet: false });
    let changed = 0;
    me.onChange = () => changed++;
    assert.equal((await me.taskAsk(t.id, 'dismiss', { key })).ok, true);
    assert.deepEqual((await individual.tasks!.pipeline.dismissed(t.id)).map((d) => [d.key, d.by]), [[key, 'me@example.com']]);
    assert.equal((await me.taskAsk(t.id, 'dismiss', { key: 'nope' })).status, 409);
    assert.equal((await me.taskAsk(t.id, 'restore', { key })).ok, true);
    assert.deepEqual(await individual.tasks!.pipeline.dismissed(t.id), []);
    assert.equal((await me.taskAsk(t.id, 'restore', { key })).status, 409);
    assert.equal(changed, 2);
    const types = (await store.ledger.taskEvents('web', t.id)).map((e) => e.type);
    assert.deepEqual(types.filter((x) => x.startsWith('task.finding_')), ['task.finding_restored', 'task.finding_dismissed']);
  });

  it('ticked findings become a new task that names them and the pull request', async () => {
    const t = await withPr();
    const me = new Actions({ service: individual, actor: 'me@example.com', passwordSet: false });
    assert.equal((await me.taskAsk(t.id, 'follow-up', { keys: [] })).status, 400);
    assert.equal((await me.taskAsk(t.id, 'follow-up', { keys: ['nope'] })).status, 409);
    const r = await me.taskAsk(t.id, 'follow-up', { keys: [findingKey(t.findings[0])] });
    assert.equal(r.ok, true);
    const made = (await store.get(r.id!))!;
    assert.equal(made.title, 'Follow-up: T');
    assert.match(made.body, new RegExp(`task #${t.num} \\(PR #${t.prNumber}`));
    assert.match(made.body, /- \[P2\] `a\.ts`: A small thing\./);
  });

  it('createTask needs a pipeline project and a title, and trims the title to 200', async () => {
    const me = new Actions({ service: individual, actor: 'me@example.com', passwordSet: false });
    assert.equal((await me.createTask('web', '   ', 'x')).status, 400);
    assert.equal((await me.createTask('nopipe', 'T', 'x')).status, 400);
    const r = await me.createTask('web', 'T'.repeat(300), 'x');
    assert.equal(r.ok, true);
    assert.equal((await store.get(r.id!))!.title.length, 200);
  });

  it('tier rejects anything but low or medium; unknown project or task is 404', async () => {
    const me = new Actions({ service: individual, actor: 'me@example.com', passwordSet: false });
    assert.equal((await me.tier('web', 'high', true, false)).status, 400);
    assert.equal((await me.tier('nope', 'low', true, false)).status, 404);
    assert.equal((await me.kill('nope', true)).status, 404);
    assert.equal((await me.recheck('nope', 1)).status, 404);
    assert.equal((await me.taskAction(99999, 'retry', '', '')).status, 404);
  });

  it('a tier that has not graduated is refused with 409 unless forced', async () => {
    const me = new Actions({ service: individual, actor: 'me@example.com', passwordSet: false });
    const r = await me.tier('web', 'medium', true, false);
    assert.equal(r.status, 409);
    assert.ok(r.error);
  });

  it('project summaries say when the kill switch for all projects is on', async () => {
    const me = new Actions({ service: individual, actor: 'me@example.com', passwordSet: false });
    const deps = { service: individual, spend: null } as unknown as ApiDeps;
    await me.kill('*', true);
    let s = await projectSummaries(deps);
    assert.ok(s.every((p) => p.killed && p.killScope === 'global'));
    await me.kill('*', false);
    await me.kill('web', true);
    s = await projectSummaries(deps);
    assert.equal(s.find((p) => p.id === 'web')!.killScope, 'project');
    assert.equal(s.find((p) => p.id === 'nopipe')!.killScope, undefined);
    assert.match(s.find((p) => p.id === 'web')!.killedAt ?? '', /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(s.find((p) => p.id === 'nopipe')!.killedAt, undefined);
    assert.equal(s.find((p) => p.id === 'web')!.week.spendUsd, null);
    await me.kill('web', false);
  });

  it('onChange fires after a successful action only', async () => {
    let n = 0;
    const a = new Actions({ service: team, actor: null, passwordSet: false });
    a.onChange = () => n++;
    await a.kill('web', true);
    assert.equal(n, 1);
    await a.kill('web', false);
    assert.equal(n, 1);
    await a.recheck('web', 5);
    assert.equal(n, 2);
  });
});

describe('actions: approve and merge', () => {
  const head = 'abc123';
  async function setup(over: Partial<FactoryConfig> = {}) {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const host = new FakeHost();
    host.files.set('main:.masna/policy.yml', examplePolicyText);
    const client = new FakeEnforceClient();
    const cfg: FactoryConfig = { home: '/tmp', deployment: 'individual', projects: [project('web', { mode: 'enforce', enforce: { ciChecks: ['test'] } })], ...over };
    const service = new FactoryService(cfg, ledger, { hostFor: () => host, enforceClientFor: () => client, log: () => {} } as any);
    let drained = 0;
    (service as any).drain = async () => void drained++;
    await ledger.recordDecision({ project: 'web', prNumber: 7, headSha: head, baseSha: 'b', policyHash: 'ph', policySource: 's', mode: 'enforce', deterministicTier: 'high', finalTier: 'high', verdict: 'needs_human', reasons: ['r'], tripwires: [], facts: pr([file('src/a.ts')], { number: 7, headSha: head, baseRef: 'main', author: 'me' }) });
    const me = new Actions({ service, actor: 'me@example.com', passwordSet: false });
    return { ledger, service, client, me, drained: () => drained };
  }

  it('does not merge a pull request agents are working on again', async () => {
    const s = await setup();
    s.client.pr(7, head);
    const task = { id: 19, num: 6, prNumber: 7, source: 'dashboard', state: 'reviewing' };
    (s.service as any).tasks = { store: { list: async () => [task] } };
    const r = await s.me.approveAndMerge('web', 7, head);
    assert.equal(r.status, 409);
    assert.match(r.error!, /task #6/);
    task.state = 'pr_open';
    assert.equal((await s.me.approveAndMerge('web', 7, head)).ok, true);
  });

  it('records the approval for the head the person saw and queues the merge', async () => {
    const s = await setup();
    s.client.pr(7, head);
    const r = await s.me.approveAndMerge('web', 7, head);
    assert.equal(r.ok, true, r.error);
    const a = (await s.service.enforce!.state.approval('web', 7))!;
    assert.deepEqual([a.sha, a.by], [head, 'me@example.com']);
    const events = await s.ledger.events({ project: 'web' });
    assert.ok(events.some((e) => e.type === 'enforce.approved' && (e.payload as { by: string }).by === 'me@example.com'));
    assert.ok((await s.ledger.recentJobs(10)).some((j) => j.prNumber === 7 && j.status === 'queued'));
    assert.equal(s.drained(), 1);
  });

  it('approving or checking again does not wait behind a queued retry, and starts the tries over', async () => {
    const s = await setup();
    s.client.pr(7, head);
    const st = s.service.enforce!.state;
    for (const act of [() => s.me.approveAndMerge('web', 7, head), () => s.me.recheck('web', 7)]) {
      await st.setRefusal('web', 7, { sha: head, message: 'Base branch was modified.', tries: 3, retrying: true });
      await s.ledger.enqueue('web', 7, 'gate', 'retry: merge refused', 60_000);
      assert.equal((await act()).ok, true);
      const job = (await s.ledger.claimNext())!;
      assert.equal(job?.prNumber, 7, 'runs now');
      await s.ledger.completeJob(job.id);
      assert.equal(await st.refusal('web', 7), null);
    }
  });

  it('with no CI listed, a person can still approve, unless a reported check fails or runs', async () => {
    const s = await setup({ projects: [project('web', { mode: 'enforce', enforce: { ciChecks: [] } })] });
    s.client.pr(7, head);
    s.client.runs.set(head, [{ name: 'lint', status: 'completed', conclusion: 'failure', id: 1 }]);
    assert.match((await s.me.approveAndMerge('web', 7, head)).error!, /failing: lint/);
    s.client.runs.set(head, [{ name: 'lint', status: 'in_progress', id: 2 }]);
    assert.match((await s.me.approveAndMerge('web', 7, head)).error!, /still running/);
    s.client.runs.set(head, []);
    const r = await s.me.approveAndMerge('web', 7, head);
    assert.equal(r.ok, true, r.error);
    assert.equal((await s.service.enforce!.state.approval('web', 7))!.sha, head);
  });

  it('refuses a stale head, red or pending CI, the kill switch, a team dashboard and an unknown person', async () => {
    const s = await setup();
    s.client.pr(7, head);
    assert.equal((await s.me.approveAndMerge('web', 7, 'older')).status, 409);
    s.client.runs.set(head, [{ name: 'test', status: 'completed', conclusion: 'failure', id: 1 }]);
    assert.match((await s.me.approveAndMerge('web', 7, head)).error!, /failing: test/);
    s.client.runs.set(head, [{ name: 'test', status: 'in_progress', id: 2 }]);
    assert.match((await s.me.approveAndMerge('web', 7, head)).error!, /still running/);
    s.client.pr(7, head);
    await s.service.enforce!.state.setKill('web', true, 'me');
    assert.match((await s.me.approveAndMerge('web', 7, head)).error!, /kill switch/);
    await s.service.enforce!.state.setKill('web', false, 'me');
    assert.match((await new Actions({ service: s.service, actor: null, passwordSet: false }).approveAndMerge('web', 7, head)).error!, /MASNA_USER/);
    assert.equal((await s.me.approveAndMerge('web', 99, head)).status, 404);
    assert.equal(await s.service.enforce!.state.approval('web', 7), null);
    const t = await setup({ deployment: 'team' });
    assert.match((await new Actions({ service: t.service, actor: 'me@example.com', passwordSet: true }).approveAndMerge('web', 7, head)).error!, /team dashboard/);
  });

  it('refuses a project outside enforce mode', async () => {
    const s = await setup({ projects: [project('web', { mode: 'observe' })] });
    assert.match((await s.me.approveAndMerge('web', 7, head)).error!, /not in enforce mode/);
  });
});
