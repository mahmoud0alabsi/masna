import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FactoryConfig, ProjectConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { afterMerge, branchResult, deleteNow, deletesAfterMerge, restore, setBranchChoice } from '../src/enforce/branch-cleanup.ts';
import { EnforceState } from '../src/enforce/state.ts';
import { Ledger } from '../src/ledger.ts';
import { FactoryService } from '../src/service.ts';
import { Actions } from '../src/api/actions.ts';
import { prDetail } from '../src/api/views.ts';
import { applyConfigPatch } from '../src/api/config-edit.ts';
import { FakeEnforceClient } from './fakes.ts';
import { examplePolicyText, FakeHost, file, pr, project } from './helpers.ts';

async function unit(over: Partial<ProjectConfig> = {}) {
  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const state = new EnforceState(ledger, {});
  const client = new FakeEnforceClient();
  const p = project('web', { deleteBranch: true, ...over });
  const d = { client: () => client, state, ledger, now: () => new Date('2026-12-20T10:00:00Z') };
  const run = (n: number, killed = false) => afterMerge(d, p, n, { killed, defaultBranch: 'main', head: client.prBranches.get(n)?.head });
  const events = async () => (await ledger.events({ project: 'web' })).filter((e) => e.type.startsWith('branch.')).map((e) => `${e.type}:${e.payload.branch}`);
  return { ledger, state, client, p, d, run, events };
}

describe('branch cleanup after merge', () => {
  it('the PR choice wins over the project setting', () => {
    assert.equal(deletesAfterMerge({ deleteBranch: true }, null), true);
    assert.equal(deletesAfterMerge({ deleteBranch: true }, 'keep'), false);
    assert.equal(deletesAfterMerge({}, null), false);
    assert.equal(deletesAfterMerge({}, 'delete'), true);
  });

  it('deletes a merged branch once, and records it', async () => {
    const s = await unit();
    s.client.branchPr(7, 'masna/add-login');
    const r = await s.run(7);
    assert.equal(r?.status, 'deleted');
    assert.equal(r?.sha, 'h7');
    assert.deepEqual(s.client.deleted, ['masna/add-login']);
    assert.equal(await s.run(7), null, 'a second outcome does nothing');
    assert.deepEqual(await s.events(), ['branch.deleted:masna/add-login']);
  });

  it('keeps it when the project keeps branches, or this PR chose to keep it, and records nothing', async () => {
    const off = await unit({ deleteBranch: undefined });
    off.client.branchPr(7, 'feature');
    assert.equal(await off.run(7), null);
    assert.deepEqual(off.client.deleted, []);
    assert.equal(await branchResult(off.state, 'web', 7), null, 'the PR page offers Delete branch');

    const kept = await unit();
    kept.client.branchPr(7, 'feature');
    await setBranchChoice(kept.state, 'web', 7, 'keep');
    assert.equal(await kept.run(7), null);
    assert.deepEqual(kept.client.deleted, []);
  });

  it('deletes after merge when the project keeps branches but this PR asked for it', async () => {
    const s = await unit({ deleteBranch: undefined });
    s.client.branchPr(7, 'feature');
    await setBranchChoice(s.state, 'web', 7, 'delete');
    assert.equal((await s.run(7))?.status, 'deleted');
  });

  it('keeps branches it must not touch, and says why', async () => {
    const cases: [string, (s: Awaited<ReturnType<typeof unit>>) => void, RegExp][] = [
      ['fork', (s) => s.client.branchPr(7, 'feature', { fromFork: true }), /fork/],
      ['protected', (s) => { s.client.branchPr(7, 'release/1.x'); s.client.branches.get('release/1.x')!.protected = true; }, /protected/],
      ['default', (s) => s.client.branchPr(7, 'main', { base: 'develop' }), /default branch/],
      ['moved', (s) => { s.client.branchPr(7, 'feature'); s.client.branches.get('feature')!.sha = 'newer'; }, /new commits since the PR was merged/],
      ['shared head', (s) => { s.client.branchPr(7, 'feature'); s.client.openOn.set(9, { head: 'feature', base: 'main' }); }, /open PR #9 uses it/],
    ];
    for (const [name, arrange, why] of cases) {
      const s = await unit();
      arrange(s);
      const r = await s.run(7);
      assert.equal(r?.status, 'kept', name);
      assert.match(r!.reason!, why, name);
      assert.deepEqual(s.client.deleted, [], name);
      assert.deepEqual(await s.events(), [`branch.kept:${s.client.prBranches.get(7)!.head}`], name);
    }
  });

  it('moves stacked PRs onto the merged PR base, then deletes', async () => {
    const s = await unit();
    s.client.branchPr(7, 'step-1');
    s.client.openOn.set(8, { head: 'step-2', base: 'step-1' });
    const r = await s.run(7);
    assert.equal(r?.status, 'deleted');
    assert.deepEqual(r?.retargeted, [8]);
    assert.deepEqual(s.client.retargeted, [{ pr: 8, base: 'main' }]);
  });

  it('a branch already gone, a GitHub refusal, and the kill switch', async () => {
    const gone = await unit();
    gone.client.branchPr(7, 'feature');
    gone.client.branches.delete('feature');
    assert.equal((await gone.run(7))?.status, 'gone');

    const refused = await unit();
    refused.client.branchPr(7, 'feature');
    refused.client.refuseDelete.set('feature', 'Cannot delete this branch');
    const r = await refused.run(7);
    assert.equal(r?.status, 'failed');
    assert.match(r!.reason!, /Cannot delete this branch/);

    const killed = await unit();
    killed.client.branchPr(7, 'feature');
    const k = await killed.run(7, true);
    assert.equal(k?.status, 'kept');
    assert.match(k!.reason!, /kill switch/);
    assert.deepEqual(killed.client.deleted, []);
  });

  it('Restore puts a deleted branch back at its last commit, and it can be deleted again', async () => {
    const s = await unit();
    s.client.branchPr(7, 'feature');
    await s.run(7);
    assert.equal(s.client.branches.has('feature'), false);
    const r = await restore(s.d, s.p, 7, 'me@x.dev');
    assert.ok(r.ok && r.result.status === 'restored' && r.result.by === 'me@x.dev');
    assert.deepEqual(s.client.branches.get('feature'), { sha: 'h7', protected: false });
    assert.equal((await restore(s.d, s.p, 7, 'me@x.dev')).ok, false, 'only after a delete');
    assert.equal(await s.run(7), null, 'the outcome job does not delete it again');
    assert.equal((await deleteNow(s.d, s.p, 7, 'me@x.dev', 'main')).status, 'deleted');
    assert.deepEqual(await s.events(), ['branch.deleted:feature', 'branch.restored:feature', 'branch.deleted:feature']);
  });

  it('Restore refuses when a branch of that name exists again', async () => {
    const s = await unit();
    s.client.branchPr(7, 'feature');
    await s.run(7);
    s.client.branches.set('feature', { sha: 'someone-else', protected: false });
    const r = await restore(s.d, s.p, 7, 'me@x.dev');
    assert.ok(!r.ok && /exists again/.test(r.why));
  });

  it('Delete branch works on a kept or closed PR, never on an open one', async () => {
    const s = await unit({ deleteBranch: undefined });
    s.client.branchPr(7, 'feature', { state: 'closed' });
    const r = await deleteNow(s.d, s.p, 7, 'me@x.dev', 'main');
    assert.equal(r.status, 'deleted');
    assert.equal(r.by, 'me@x.dev');
    s.client.branchPr(8, 'wip', { state: 'open' });
    assert.equal((await deleteNow(s.d, s.p, 8, 'me@x.dev', 'main')).status, 'failed');
    assert.deepEqual(s.client.deleted, ['feature']);
  });
});

async function service(over: Partial<ProjectConfig> = {}, login?: string) {
  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const host = new FakeHost();
  host.files.set('main:.masna/policy.yml', examplePolicyText);
  const client = new FakeEnforceClient();
  const p = project('web', { mode: 'observe', deleteBranch: true, ...over });
  const cfg: FactoryConfig = { home: '/tmp/x', deployment: 'individual', projects: [p], ...(login ? { githubLogin: login } : {}) };
  const svc = new FactoryService(cfg, ledger, { hostFor: () => host, enforceClientFor: () => client, log: () => {}, tasks: null });
  host.prs.set(7, pr([file('docs/guide.md')], { number: 7, headSha: 'h7', title: 'PR 7', headRef: 'feature', headRepo: 'acme/web' }));
  client.branchPr(7, 'feature');
  const merge = async () => {
    host.prs.get(7)!.state = 'merged';
    host.merged = [{ number: 7, title: 'PR 7', state: 'merged', mergedAt: '2026-12-20T09:00:00Z' }];
    await ledger.enqueue('web', 7, 'outcome', 'webhook: closed');
    for (let j = await ledger.claimNext(); j; j = await ledger.claimNext()) {
      await svc.runJob(j);
      await ledger.completeJob(j.id);
    }
  };
  return { ledger, host, client, p, svc, merge };
}

describe('branch cleanup in the service', () => {
  it('deletes the branch when the outcome job sees the merge, in any mode', async () => {
    const s = await service();
    await s.svc.judge(s.p, 7);
    await s.merge();
    assert.deepEqual(s.client.deleted, ['feature']);
  });

  it('leaves branches of PRs that are not yours alone', async () => {
    const s = await service({}, 'me-dev');
    s.host.prs.get(7)!.author = 'alice';
    await s.merge();
    assert.deepEqual(s.client.deleted, []);
  });

  it('the PR page shows the plan, the choice can change while open, and Delete branch after', async () => {
    const s = await service({ deleteBranch: undefined });
    await s.svc.judge(s.p, 7);
    const actions = new Actions({ service: s.svc, actor: 'me@x.dev', passwordSet: false });
    let v = (await prDetail({ service: s.svc } as any, 'web', 7, 'me@x.dev'))!.branch;
    assert.deepEqual([v.name, v.projectDeletes, v.choice, v.willDelete, v.canChange], ['feature', false, null, false, true]);

    assert.equal((await actions.branchChoice('web', 7, 'delete')).ok, true);
    v = (await prDetail({ service: s.svc } as any, 'web', 7, 'me@x.dev'))!.branch;
    assert.deepEqual([v.choice, v.willDelete], ['delete', true]);
    assert.equal((await actions.branchChoice('web', 7, 'nonsense')).ok, false);

    await s.merge();
    assert.deepEqual(s.client.deleted, ['feature']);
    v = (await prDetail({ service: s.svc } as any, 'web', 7, 'me@x.dev'))!.branch;
    assert.equal(v.result?.status, 'deleted');
    const late = await actions.branchChoice('web', 7, 'keep');
    assert.equal(late.ok, false, 'no choice after the merge');
  });

  it('the choice is locked once you approve, until the merge stops', async () => {
    const s = await service({ deleteBranch: undefined });
    await s.svc.judge(s.p, 7);
    const actions = new Actions({ service: s.svc, actor: 'me@x.dev', passwordSet: false });
    const view = async () => (await prDetail({ service: s.svc } as any, 'web', 7, 'me@x.dev'))!.branch;
    const st = s.svc.enforce!.state;
    const head = s.host.prs.get(7)!.headSha;
    assert.equal((await view()).locked, false);

    await st.setApproval('web', 7, { sha: head, by: 'me@x.dev', at: new Date().toISOString() });
    assert.equal((await view()).locked, true);
    const r = await actions.branchChoice('web', 7, 'delete');
    assert.equal(r.status, 409);
    assert.equal((await view()).choice, null);

    await st.setRefusal('web', 7, { sha: head, message: 'no', tries: 4, retrying: false });
    assert.equal((await view()).locked, false, 'Masna gave up: it can change again');
    await st.setRefusal('web', 7, null);
    await st.setApproval('web', 7, { sha: 'older', by: 'me@x.dev', at: new Date().toISOString() });
    assert.equal((await view()).locked, false, 'an approval of an older commit does not count');
  });

  it('asks GitHub for the branch of a PR judged before branch names were stored', async () => {
    const s = await service();
    delete s.host.prs.get(7)!.headRef;
    delete s.host.prs.get(7)!.headRepo;
    await s.svc.judge(s.p, 7);
    const v = (await prDetail({ service: s.svc } as any, 'web', 7, 'me@x.dev'))!.branch;
    assert.deepEqual([v.name, v.fromFork, v.willDelete], ['feature', false, true]);
  });

  it('Delete branch from the dashboard needs to know who you are', async () => {
    const s = await service({ deleteBranch: undefined });
    s.client.prBranches.get(7)!.state = 'merged';
    const anon = new Actions({ service: s.svc, actor: null, passwordSet: false });
    assert.equal((await anon.deleteBranch('web', 7)).status, 403);
    const me = new Actions({ service: s.svc, actor: 'me@x.dev', passwordSet: false });
    const r = await me.deleteBranch('web', 7);
    assert.equal(r.ok, true);
    assert.deepEqual(s.client.deleted, ['feature']);
  });

  it('the setting is saved from the dashboard and in masna.yml', () => {
    const p = project('web');
    const on = applyConfigPatch(p, { deleteBranch: true });
    assert.ok('next' in on && on.next.deleteBranch === true && on.changed.includes('deleteBranch'));
    const off = applyConfigPatch({ ...p, deleteBranch: true }, { deleteBranch: false });
    assert.ok('next' in off && off.next.deleteBranch === undefined);
    assert.ok('error' in applyConfigPatch(p, { deleteBranch: 'yes' }));
  });
});
