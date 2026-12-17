import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { Actions } from '../src/api/actions.ts';
import { projectSummaries, type ApiDeps } from '../src/api/views.ts';
import type { FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { parsePolicy } from '../src/policy.ts';
import { FactoryService } from '../src/service.ts';
import { Pipeline } from '../src/tasks/pipeline.ts';
import { TaskStore } from '../src/tasks/store.ts';
import type { TaskSystem } from '../src/tasks/wiring.ts';
import { FakeEnforceClient } from './fakes.ts';
import { examplePolicyText, FakeHost, project } from './helpers.ts';

function taskSystem(store: TaskStore, cfg: FactoryConfig): TaskSystem {
  const policy = parsePolicy('version: 1\n');
  const pipeline = new Pipeline({
    store, cfg,
    runnerFor: () => { throw new Error('no agents here'); },
    sandbox: { available: async () => false, run: async () => ({ code: 1, stdout: '', stderr: '', timedOut: false }) },
    workspace: { clone: async () => {}, reset: async () => {}, diff: async () => ({ files: [], patch: '' }), commitAll: async () => '', push: async () => {}, fetchBranch: async () => null, isAncestor: async () => true, resetTo: async () => {},
      head: async () => '', treeHash: async () => '', treeOf: async () => '', changedSince: async () => [], publish: async () => {} },
    writerFor: () => ({ createPullRequest: async () => ({ number: 1, url: '' }), updatePullRequest: async () => {}, setDraft: async () => {}, branchProtected: async () => true }),
    linearFor: () => null,
    loadPolicy: async () => ({ policy, defaultBranch: 'main' }),
    enqueue: async () => {},
    log: () => {},
  } as any);
  return { store, pipeline, linearFor: () => null };
}

describe('actions', () => {
  let store: TaskStore;
  let individual: FactoryService;
  let team: FactoryService;

  before(async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    store = new TaskStore(ledger);
    const host = new FakeHost();
    host.files.set('main:.factory/policy.yml', examplePolicyText);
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
    assert.deepEqual(a.can(), { killOn: true, killOff: false, tiers: false, approve: false, tasks: true, recheck: true, retryJobs: false, config: false });
    assert.equal((await a.kill('web', true)).status, 200);
    assert.equal((await team.enforce!.state.killed('web')).on, true);
    assert.equal((await a.kill('web', false)).status, 403);
    assert.equal((await a.tier('web', 'low', true, false)).status, 403);
    await new Actions({ service: individual, actor: 'me@example.com', passwordSet: false }).kill('web', false);
  });

  it('a team dashboard with a password may switch tiers and the kill switch', () => {
    const a = new Actions({ service: team, actor: null, passwordSet: true });
    assert.deepEqual(a.can(), { killOn: true, killOff: true, tiers: true, approve: false, tasks: true, recheck: true, retryJobs: true, config: false });
  });

  it('approve: refused in team mode, refused without FACTORY_USER, binds to the plan hash', async () => {
    const t = await inReview();
    const teamActions = new Actions({ service: team, actor: null, passwordSet: true });
    const noActor = new Actions({ service: individual, actor: null, passwordSet: false });
    const me = new Actions({ service: individual, actor: 'me@example.com', passwordSet: false });
    assert.match((await teamActions.taskAction(t.id, 'approve', t.planHash!, '')).error!, /Linear/);
    assert.match((await noActor.taskAction(t.id, 'approve', t.planHash!, '')).error!, /FACTORY_USER/);
    assert.equal((await me.taskAction(t.id, 'approve', 'stale-hash', '')).status, 403);
    assert.equal((await me.taskAction(t.id, 'approve', t.planHash!, '')).ok, true);
    assert.equal((await store.get(t.id))!.state, 'approved');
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
