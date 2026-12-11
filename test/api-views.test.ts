import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { FactoryConfig } from '../src/config.ts';
import { SpendStore } from '../src/cost/spend.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { RevertStore } from '../src/revert/store.ts';
import { FactoryService } from '../src/service.ts';
import { TaskStore } from '../src/tasks/store.ts';
import type { TaskState } from '../src/tasks/types.ts';
import { ledgerView, orchestration, prDetail, projectSummaries, settingsView, signalOfWatch, taskDetail, type ApiDeps } from '../src/api/views.ts';
import { pr as prFacts, file, project } from './helpers.ts';

const NOW = Date.parse('2026-12-12T12:00:00Z');
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();

describe('api views', () => {
  let ledger: Ledger;
  let store: TaskStore;
  let reverts: RevertStore;
  let deps: ApiDeps;

  const taskIn = async (title: string, path: TaskState[], extra: Record<string, unknown> = {}) => {
    const t = await store.create({ project: 'web', source: 'dashboard', title, body: 'b' });
    let from: TaskState = 'new';
    for (const to of path) {
      await store.transition(t.id, [from], to, to === path[path.length - 1] ? extra : {}, { type: 't' });
      from = to;
    }
    return t.id;
  };
  const decide = async (n: number, verdict: string, title = `PR ${n}`) => {
    await ledger.recordDecision({
      project: 'web', prNumber: n, headSha: `h${n}`, baseSha: 'b', policyHash: 'p', policySource: 's', mode: 'observe',
      deterministicTier: 'low', finalTier: 'low', verdict: verdict as any, reasons: [], tripwires: [], llm: null,
      facts: prFacts([file('a.ts')], { number: n, title }),
    } as any);
  };
  const watch = async (n: number, status: string, updatedAt: string) => {
    await reverts.start({ project: 'web', pr: n, title: `PR ${n}`, mergeSha: `m${n}`, beforeSha: `b${n}`, mergedAt: updatedAt, auto: true } as any);
    await reverts.update('web', n, { status: status as any });
    await ledger.db.query('UPDATE merge_watch SET updated_at = $1 WHERE project = $2 AND pr = $3', [updatedAt, 'web', n]);
  };

  beforeEach(async () => {
    ledger = await Ledger.open(new SqliteDb(':memory:'));
    store = new TaskStore(ledger);
    reverts = new RevertStore(ledger.db);
    const cfg: FactoryConfig = { home: '/tmp', deployment: 'individual', projects: [project('web', { pipeline: true }), project('api')] };
    const service = new FactoryService(cfg, ledger, { log: () => {}, tasks: { store, pipeline: { approversFor: async () => null } as any, linearFor: () => null } });
    deps = { service, spend: new SpendStore(ledger.db), now: () => NOW };
  });

  it('signalOfWatch follows the broke-main rule', () => {
    assert.equal(signalOfWatch('watching', ago(1), NOW), 'running');
    assert.equal(signalOfWatch('rerun_requested', ago(1), NOW), 'running');
    for (const s of ['reverting', 'revert_open', 'reported'] as const) assert.equal(signalOfWatch(s, '2026-12-01T00:00:00Z', NOW), 'broke_main');
    assert.equal(signalOfWatch('unconfirmed', ago(60), NOW), 'needs_person');
    assert.equal(signalOfWatch('reverted', ago(23 * 60), NOW), 'broke_main');
    assert.equal(signalOfWatch('reverted', ago(25 * 60), NOW), null);
    assert.equal(signalOfWatch('clean', ago(1), NOW), null);
    assert.equal(signalOfWatch('skipped', ago(1), NOW), null);
  });

  it('orchestration puts only work in motion on the canvas', async () => {
    const review = await taskIn('review me', ['planning', 'plan_review'], { plan: 'p', planHash: 'h' });
    const building = await taskIn('build me', ['planning', 'plan_review', 'approved', 'building']);
    await taskIn('done', ['planning', 'plan_review', 'approved', 'building', 'reviewing', 'pr_open', 'done']);
    await taskIn('cancelled', ['cancelled']);
    const stuck = await taskIn('stuck', ['planning', 'stuck'], { resumeState: 'planning', stuckReason: 'x' });
    await decide(7, 'needs_human');
    await decide(8, 'would_auto_merge');
    await decide(9, 'would_auto_merge');
    await ledger.recordOutcome({ project: 'web', prNumber: 8, state: 'merged', mergedAt: ago(10), approvals: 0, changesRequested: 0, reverted: false });
    await ledger.recordOutcome({ project: 'web', prNumber: 9, state: 'merged', mergedAt: ago(20), approvals: 0, changesRequested: 0, reverted: false });
    await watch(12, 'revert_open', ago(30));
    await watch(8, 'watching', ago(5));

    const v = (await orchestration(deps, 'web'))!;
    const ids = v.items.map((i) => i.id).sort();
    assert.deepEqual(ids, ['pr:7', 'pr:8', `task:${building}`, `task:${review}`, `task:${stuck}`, 'watch:12', 'watch:8'].sort());
    const item = (id: string) => v.items.find((i) => i.id === id)!;
    assert.equal(item(`task:${stuck}`).signal, 'needs_person');
    assert.equal(item(`task:${stuck}`).stage, 'tasks');
    assert.equal(item(`task:${review}`).signal, 'needs_person');
    assert.equal(item(`task:${building}`).stage, 'building');
    assert.equal(item(`task:${building}`).signal, 'running');
    assert.equal(item('pr:7').stage, 'gate');
    assert.equal(item('pr:7').signal, 'needs_person');
    assert.equal(item('pr:8').signal, 'done');
    assert.equal(item('watch:12').signal, 'broke_main');
    assert.equal(item('watch:8').stage, 'after_merge');
    assert.deepEqual(v.strip, { planned: 2, building: 1, atGate: 1, needsYou: 3, merged7d: 2, brokeMain: 1 });
    assert.ok(v.edges.some((e) => e.from === 'pr:8' && e.to === 'watch:8'));
  });

  it('orchestration links a task to its PR', async () => {
    const t = await taskIn('with pr', ['planning', 'plan_review', 'approved', 'building', 'reviewing', 'pr_open'], { prNumber: 7, prUrl: 'u' });
    await decide(7, 'needs_human');
    const v = (await orchestration(deps, 'web'))!;
    assert.ok(v.edges.some((e) => e.from === `task:${t}` && e.to === 'pr:7'));
    assert.equal(v.items.find((i) => i.id === `task:${t}`)!.stage, 'gate');
  });

  it('agents lists the running run per task with its finished steps', async () => {
    const t = await taskIn('build me', ['planning', 'plan_review', 'approved', 'building']);
    const run = async (role: any, ok: boolean | null) => {
      const id = await store.startRun({ taskId: t, role, runner: 'claude-code', startedAt: ago(5) });
      if (ok !== null) await store.finishRun(id, { exitCode: ok ? 0 : 1, ok, summary: '', usage: null, transcriptPath: null });
    };
    await run('plan', true);
    await run('build', true);
    await run('test', null);
    const a = (await orchestration(deps, 'web'))!.agents;
    assert.equal(a.length, 1);
    assert.equal(a[0].task, t);
    assert.equal(a[0].role, 'test');
    assert.equal(a[0].runner, 'claude-code');
    assert.deepEqual(a[0].steps, [{ role: 'plan', ok: true }, { role: 'build', ok: true }, { role: 'test', ok: null }]);
  });

  it('feed reads from the ledger, newest first, for this project only', async () => {
    await ledger.recordEvent('api', 'task.created', { task: 1, source: 'dashboard' });
    for (let i = 0; i < 35; i++) await ledger.recordEvent('web', 'task.created', { task: i, source: 'dashboard' });
    const f = (await orchestration(deps, 'web'))!.feed;
    assert.equal(f.length, 30);
    assert.ok(f.every((e) => e.project === 'web'));
    assert.ok(f[0].seq > f[1].seq);
    assert.equal(f[0].text, 'Task created from dashboard');
    assert.equal(f[0].task, 34);
  });

  it('projectSummaries sorts broke-main and needs-you first', async () => {
    await ledger.db.query("INSERT INTO merge_watch (project, pr, title, merge_sha, before_sha, merged_at, auto, status, auto_merge, updated_at) VALUES ('api', 3, 't', 'm', 'b', $1, 1, 'revert_open', 0, $1)", [ago(5)]);
    const s = await projectSummaries(deps);
    assert.deepEqual(s.map((p) => p.id), ['api', 'web']);
    assert.equal(s[0].signals.brokeMain, 1);
  });

  it('orchestration and prDetail return null for an unknown project or PR', async () => {
    assert.equal(await orchestration(deps, 'nope'), null);
    assert.equal(await prDetail(deps, 'web', 999), null);
    await decide(7, 'needs_human');
    assert.equal((await prDetail(deps, 'web', 7))!.history[0].prNumber, 7);
  });

  it('settingsView names the token env vars, never their values', async () => {
    const v = (await settingsView(deps, 'web'))!;
    assert.equal(typeof v.tokenEnv, 'string');
    assert.ok(v.tokenEnv.length > 0);
    assert.ok(!('token' in v));
  });

  it('taskDetail and ledgerView gather what the pages show', async () => {
    const t = await taskIn('detail', ['planning', 'plan_review'], { plan: 'p', planHash: 'h' });
    const d = (await taskDetail(deps, t, 'me@example.com'))!;
    assert.equal(d.task.id, t);
    assert.equal(d.canApproveHere, true);
    await deps.service.ledger.recordEvent('web', 'task.cancelled', { task: t });
    const worded = (await taskDetail(deps, t, null))!.events.find((e) => e.type === 'task.cancelled');
    assert.equal(typeof worded?.text, 'string', 'task events carry their worded text');
    assert.equal(worded?.task, t);
    assert.equal(await taskDetail(deps, 9999, null), null);
    const l = await ledgerView(deps);
    assert.equal(l.verify.ok, true);
    assert.ok(l.events.length > 0);
  });
});
