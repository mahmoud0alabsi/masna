import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RunRecorder, runEventsFile } from '../src/agents/run-log.ts';
import { projectWorkspace } from '../src/config.ts';
import { beforeEach, describe, it } from 'node:test';
import type { FactoryConfig } from '../src/config.ts';
import { SpendStore } from '../src/cost/spend.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { RevertStore } from '../src/revert/store.ts';
import { FactoryService } from '../src/service.ts';
import { EnforceState } from '../src/enforce/state.ts';
import { dismissedKey, findingKey } from '../src/tasks/asks.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { resolveWorkflow } from '../src/workflow/workflow.ts';
import type { AgentRun, TaskState } from '../src/tasks/types.ts';
import { addEarlierPlan, earlierPlansKey } from '../src/tasks/earlier-plans.ts';
import { emptyLog, findingLogKey, recordRound } from '../src/tasks/finding-log.ts';
import { agentTimeOf, eventText, healthOf, ledgerView, orchestration, prDetail, prList, projectSummaries, settingsView, signalOfWatch, spendView, runFeed, taskDetail, taskAt, taskRows, type ApiDeps } from '../src/api/views.ts';
import { pipelineView, stageOfTask } from '../src/api/pipeline.ts';
import { rulesView } from '../src/api/rules-view.ts';
import { pr as prFacts, file, FakeHost, examplePolicyText, project } from './helpers.ts';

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
  const decide = async (n: number, verdict: string, title = `PR ${n}`, reasons: string[] = [], tripwires: string[] = []) => {
    await ledger.recordDecision({
      project: 'web', prNumber: n, headSha: `h${n}`, baseSha: 'b', policyHash: 'p', policySource: 's', mode: 'observe',
      deterministicTier: 'low', finalTier: 'low', verdict: verdict as any, reasons, tripwires, llm: null,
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
    const cfg: FactoryConfig = { home: fs.mkdtempSync(path.join(os.tmpdir(), 'views-')), deployment: 'individual', projects: [project('web', { pipeline: true }), project('api')] };
    const service = new FactoryService(cfg, ledger, { log: () => {}, tasks: { store, pipeline: { testView: async () => null, asksFor: async () => ({ fix: null, dismiss: null, hint: 'Only a stuck task takes a hint.', moreRounds: null }) } as any, trackerFor: () => null } });
    deps = { service, spend: new SpendStore(ledger.db), now: () => NOW };
  });

  it('says whether the repo has MASNA.md, and which task is writing it', async () => {
    const host = new FakeHost();
    // A service with nothing kept from GitHub, so each look is what GitHub says now.
    const fresh = async () => {
      await ledger.db.query('DELETE FROM kept_reads');
      const service = new FactoryService({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'rules-')), deployment: 'individual', projects: [project('web', { pipeline: true })] }, ledger, { log: () => {}, tasks: { store, pipeline: {} as any, trackerFor: () => null } });
      service.hostOf = () => host;
      return service;
    };
    const none = (await rulesView(await fresh(), 'web'))!;
    assert.deepEqual([none.state, none.url, none.task, none.cannotDraft], ['none', null, null, null]);
    const t = await store.create({ project: 'web', source: 'dashboard', title: none.draft.title, body: none.draft.body });
    assert.deepEqual((await rulesView(await fresh(), 'web'))!.task, { id: t.id, num: t.num });

    host.files.set('main:MASNA.md', '- A rule.');
    const there = (await rulesView(await fresh(), 'web'))!;
    assert.equal(there.state, 'present');
    assert.match(there.url!, /blob\/main\/MASNA\.md$/);
    host.readFile = async () => {
      throw new Error('GitHub 502');
    };
    assert.equal((await rulesView(await fresh(), 'web'))!.state, 'unknown');
    assert.equal(await rulesView(await fresh(), 'nope'), null);
  });

  it('answers the settings page without GitHub, naming what is still to come', async () => {
    const host = new FakeHost();
    host.readFile = () => new Promise(() => {});
    const service = new FactoryService({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'slow-')), deployment: 'individual', projects: [{ ...project('slow', { mode: 'enforce' }), repo: 'acme/slow' }] }, ledger, { hostFor: () => host, classifier: () => null, log: () => {}, tasks: null } as any);
    host.getDefaultBranch = () => new Promise(() => {});
    (service as any).enforceClient = () => ({ autoDeletesBranches: () => new Promise(() => {}) });
    const started = Date.now();
    const v = (await settingsView({ service, spend: new SpendStore(ledger.db) }, 'slow'))!;
    assert.ok(Date.now() - started < 1500);
    assert.deepEqual([...v.pending].sort(), ['autoDelete', 'defaultBranch', 'policy', 'rules']);
    assert.deepEqual([v.repo, v.enforce?.problems, v.enforce?.policyAuto, v.repoDeletesBranches], ['acme/slow', null, null, null]);
    assert.equal(v.defaultBranch, null);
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

  it('a stuck task and its pull request are one thing waiting, not two', async () => {
    const t = await taskIn('stuck in review', ['planning', 'plan_review', 'approved', 'building', 'reviewing', 'pr_open', 'stuck'], { prNumber: 7, prUrl: 'u', resumeState: 'pr_open', stuckReason: 'fix agent failed' });
    await decide(7, 'needs_human');
    await decide(8, 'needs_human');
    const v = (await orchestration(deps, 'web'))!;
    const signal = (id: string) => v.items.find((i) => i.id === id)!.signal;
    assert.equal(signal(`task:${t}`), 'needs_person');
    assert.equal(signal('pr:7'), 'idle', 'its task already says so');
    assert.equal(signal('pr:8'), 'needs_person', 'a pull request with no waiting task still counts');
    assert.equal(v.strip.needsYou, 2);
  });

  it('a pull request does not wait for the person while agents work on its task again', async () => {
    const t = await taskIn('new round', ['planning', 'plan_review', 'approved', 'building', 'reviewing', 'pr_open', 'fixing', 'reviewing'], { prNumber: 7, prUrl: 'u' });
    await decide(7, 'needs_human');
    const working = (await orchestration(deps, 'web'))!;
    assert.equal(working.items.find((i) => i.id === `task:${t}`)!.signal, 'running');
    assert.equal(working.items.find((i) => i.id === 'pr:7')!.signal, 'idle');
    assert.equal(working.strip.needsYou, 0);
    await store.transition(t, ['reviewing'], 'pr_open', {}, { type: 't' });
    const back = (await orchestration(deps, 'web'))!;
    assert.equal(back.items.find((i) => i.id === 'pr:7')!.signal, 'needs_person', 'the round is over: it is the person’s again');
    assert.equal(back.strip.needsYou, 1);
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

  it('project summaries list active tasks, most urgent first', async () => {
    const review = await taskIn('review me', ['planning', 'plan_review'], { plan: 'p', planHash: 'h' });
    const building = await taskIn('build me', ['planning', 'plan_review', 'approved', 'building']);
    const stuck = await taskIn('stuck', ['planning', 'stuck'], { resumeState: 'planning', stuckReason: 'x' });
    await taskIn('done', ['planning', 'plan_review', 'approved', 'building', 'reviewing', 'pr_open', 'done']);
    const s = await projectSummaries(deps);
    const web = s.find((p) => p.id === 'web')!;
    assert.deepEqual(web.now.map((n) => n.kind), ['awaiting_approval', 'stuck', 'building']);
    assert.deepEqual(web.now.map((n) => n.taskId), [review, stuck, building]);
    assert.ok(web.now.every((n) => typeof n.since === 'string'));
    assert.deepEqual(s.find((p) => p.id === 'api')!.now, []);
  });

  it('project summaries count merges this week, by the factory, and per day', async () => {
    for (const n of [1, 2, 3]) await decide(n, 'would_auto_merge');
    await ledger.db.query('UPDATE decisions SET created_at = $1', [new Date(NOW - 10 * 86400_000).toISOString()]);
    await ledger.recordOutcome({ project: 'web', prNumber: 1, state: 'merged', mergedAt: ago(60), approvals: 0, changesRequested: 0, reverted: false });
    await ledger.recordOutcome({ project: 'web', prNumber: 2, state: 'merged', mergedAt: ago(3 * 24 * 60), approvals: 1, changesRequested: 0, reverted: false });
    await ledger.recordOutcome({ project: 'web', prNumber: 3, state: 'merged', mergedAt: ago(9 * 24 * 60), approvals: 1, changesRequested: 0, reverted: false });
    // The factory's own record of what it landed: merged directly (1) or through the merge queue (2).
    await new EnforceState(ledger, {}).markAuto('web', 1, 'merged');
    await new EnforceState(ledger, {}).markAuto('web', 2, 'enqueued');
    const web = (await projectSummaries(deps)).find((p) => p.id === 'web')!;
    assert.equal(web.week.merged, 2);
    assert.equal(web.week.mergedByFactory, 2);
    assert.equal(web.daily.length, 14);
    assert.equal(web.daily[13], 1);
    assert.equal(web.daily[10], 1);
    assert.equal(web.daily[4], 1);
    assert.equal(web.daily[12], 0);
    assert.equal(web.daily[2], null);
    const api = (await projectSummaries(deps)).find((p) => p.id === 'api')!;
    assert.ok(api.daily.every((d) => d === null));
  });

  it('project summaries start the watched days at the first decision, not the latest one', async () => {
    await decide(4, 'needs_human');
    await ledger.db.query("UPDATE decisions SET created_at = $1, head_sha = 'h4-old'", [new Date(NOW - 12 * 86400_000).toISOString()]);
    await decide(4, 'needs_human'); // a new commit, judged today
    assert.equal((await ledger.decisionHistory('web', 4)).length, 2);
    const web = (await projectSummaries(deps)).find((p) => p.id === 'web')!;
    assert.equal(web.daily[0], null);
    assert.equal(web.daily[1], 0);
  });

  it('project summaries total spend for the week, and say when it is unknown', async () => {
    const at = ago(60);
    assert.equal((await projectSummaries(deps)).find((p) => p.id === 'web')!.week.spendUsd, 0);
    await deps.spend.record({ project: 'api', source: 'build', runner: 'claude', inputTokens: 10, outputTokens: 10, model: 'mystery', at } as any);
    assert.equal((await projectSummaries(deps)).find((p) => p.id === 'api')!.week.spendUsd, null);
    await deps.spend.record({ project: 'web', source: 'build', runner: 'claude', costUsd: 0.1, at } as any);
    await deps.spend.record({ project: 'web', source: 'review', runner: 'claude', costUsd: 0.05, at } as any);
    await deps.spend.record({ project: 'web', source: 'build', runner: 'claude', costUsd: 9, at: ago(8 * 24 * 60) } as any);
    const usd = (await projectSummaries(deps)).find((p) => p.id === 'web')!.week.spendUsd!;
    assert.ok(Math.abs(usd - 0.15) < 1e-9);
  });

  it('project summaries carry the last poll time when there was one', async () => {
    let web = (await projectSummaries(deps)).find((p) => p.id === 'web')!;
    assert.equal(web.lastPollAt, undefined);
    deps.service.pollStatus.set('web', { at: ago(1), ok: true });
    web = (await projectSummaries(deps)).find((p) => p.id === 'web')!;
    assert.equal(web.lastPollAt, ago(1));
    assert.equal(web.lastPollOk, true);
    assert.equal(web.pollEverySec, undefined);
    deps.service.pollStatus.set('web', { at: ago(1), ok: false, error: 'Bad credentials' });
    deps.service.pollSeconds = 300;
    web = (await projectSummaries(deps)).find((p) => p.id === 'web')!;
    assert.equal(web.lastPollOk, false);
    assert.equal(web.pollEverySec, 300);
  });

  it('task detail carries its full history even past the project newest 1000 events', async () => {
    const early = await store.create({ project: 'web', source: 'dashboard', title: 'early', body: 'b' });
    const busy = await store.create({ project: 'web', source: 'dashboard', title: 'busy', body: 'b' });
    for (let i = 0; i < 1200; i++) await ledger.recordEvent('web', 'task.step_failed', { task: busy.id, state: 'building', attempt: i, error: 'x' });
    const d = (await taskDetail(deps, early.id, null))!;
    assert.ok(d.history.some((h) => h.stage === 'request'));
    assert.ok(d.history.every((h) => !h.text.startsWith('Attempt')));
  });

  it('task detail lists the plans kept from before the current one, and no list when there are none', async () => {
    const t = await store.create({ project: 'web', source: 'dashboard', title: 'replanned', body: 'b' });
    assert.equal('earlierPlans' in (await taskDetail(deps, t.id, null))!, false);
    const older = { markdown: '## Steps\n1. Old', files: ['a.ts'], planHash: 'h1', writtenAt: '2026-01-01T10:00:00.000Z', replacedAt: '2026-01-01T11:00:00.000Z', why: 'asked' as const, note: 'Smaller' };
    const newer = { markdown: '## Steps\n1. Newer', files: ['b.ts'], planHash: 'h2', writtenAt: '2026-01-01T11:00:00.000Z', replacedAt: '2026-01-01T12:00:00.000Z', why: 'request' as const };
    await store.setCursor(earlierPlansKey(t.id), JSON.stringify(addEarlierPlan(addEarlierPlan([], older), newer)));
    assert.deepEqual((await taskDetail(deps, t.id, null))!.earlierPlans, [newer, older]);
  });

  it('task detail groups findings by the review round that raised them, once there is more than one', async () => {
    const t = await store.create({ project: 'web', source: 'dashboard', title: 'rounds', body: 'b' });
    const f = (message: string) => ({ severity: 'blocking' as const, priority: 4 as const, file: 'a.ts', message });
    const round = (log: ReturnType<typeof emptyLog>, tree: string, review: ReturnType<typeof f>[], earlier: [number, 'fixed' | 'open'][] = []) =>
      recordRound(log, { at: '2026-01-01T10:00:00.000Z', tree, reviewed: true, review, checks: [], earlier: new Map(earlier) });
    const one = round(emptyLog(), 'a', [f('leak'), f('slow'), f('noise')]);
    await store.setCursor(findingLogKey(t.id), JSON.stringify(one));
    assert.equal('findingRounds' in (await taskDetail(deps, t.id, null))!, false, 'one round needs no grouping');
    await store.setCursor(findingLogKey(t.id), JSON.stringify(round(one, 'b', [f('new')], [[1, 'fixed']])));
    await store.setCursor(dismissedKey(t.id), JSON.stringify([{ key: findingKey(f('noise')), by: 'me', at: '2026-01-01T11:00:00.000Z', message: 'noise' }]));
    const rounds = (await taskDetail(deps, t.id, null))!.findingRounds!;
    assert.deepEqual(rounds.map((r) => [r.n, r.findings.map((x) => [x.message, x.status, x.closed ?? null])]), [
      [1, [['leak', 'fixed', 2], ['slow', 'open', null], ['noise', 'dismissed', null]]],
      [2, [['new', 'open', null]]],
    ]);
    assert.equal(rounds[0].findings[0].key, findingKey(f('leak')));
  });

  it('task detail and rows carry the workflow the task runs under', async () => {
    const plain = await store.create({ project: 'web', source: 'dashboard', title: 'plain', body: 'b' });
    const d = (await taskDetail(deps, plain.id, null))!;
    assert.deepEqual([d.workflow.preset, d.workflow.name, d.workflow.settings.review], ['standard', 'Standard', 'single']);
    const careful = await store.create({ project: 'web', source: 'dashboard', title: 'careful', body: 'b', workflow: resolveWorkflow({ preset: 'careful', overrides: {} }) });
    const c = (await taskDetail(deps, careful.id, null))!;
    assert.deepEqual([c.workflow.preset, c.workflow.name, c.workflow.settings.review, c.workflow.settings.fixPrComments], ['careful', 'Careful', 'debate', true]);
    assert.equal((await taskRows(deps, 'web')).find((r) => r.id === careful.id)!.workflow!.name, 'Careful');
  });

  it('task detail warns when a plan waiting for you touches the files of unmerged work', async () => {
    const plan = async (title: string, state: 'plan_review' | 'pr_open') => {
      const t = await store.create({ project: 'web', source: 'dashboard', title, body: 'b' });
      await store.transition(t.id, ['new'], state, { planFiles: ['src/shared.ts'], ...(state === 'pr_open' ? { approvedBy: 'you' } : {}) }, { type: 'task.planned' });
      return t.id;
    };
    const open = await plan('first', 'pr_open');
    const waiting = await plan('second', 'plan_review');
    const d = (await taskDetail(deps, waiting, null))!;
    assert.deepEqual(d.overlaps?.map((o) => [o.task, o.files]), [[open, ['src/shared.ts']]]);
    assert.equal('overlaps' in (await taskDetail(deps, open, null))!, false);
  });

  it('task detail reports cost only when a run was priced', async () => {
    const id = await taskIn('cost', ['planning']);
    const r1 = await store.startRun({ taskId: id, role: 'plan', runner: 'claude-code', startedAt: ago(10) });
    await store.finishRun(r1, { exitCode: 0, ok: true, summary: '', usage: null, transcriptPath: null });
    assert.equal('costUsd' in (await taskDetail(deps, id, null))!, false);
    const r2 = await store.startRun({ taskId: id, role: 'build', runner: 'claude', startedAt: ago(5) });
    await store.finishRun(r2, { exitCode: 0, ok: true, summary: '', usage: { costUsd: 0.4 }, transcriptPath: null });
    assert.equal((await taskDetail(deps, id, null))!.costUsd, 0.4);
  });

  it('a run from before events were saved shows its whole result from the log, not the first 500 characters', async () => {
    const id = await taskIn('old run', ['planning']);
    const answer = `## Plan\n${'word '.repeat(300)}end`;
    const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'log-')), '1-plan.log');
    fs.writeFileSync(log, `the prompt\n\n===== output =====\n${JSON.stringify({ type: 'result', result: answer })}\n\n--- stderr ---\n`);
    const run = await store.startRun({ taskId: id, role: 'plan', runner: 'claude-code', startedAt: new Date(NOW).toISOString() });
    await store.finishRun(run, { exitCode: 0, ok: true, summary: answer.slice(0, 500), usage: null, transcriptPath: log });
    const feed = (await runFeed(deps, id, run, 0))!;
    assert.deepEqual([feed.recorded, feed.run.summary], [false, answer]);
  });

  it('a run feed gives the events since where the reader stopped, and says when nothing was recorded', async () => {
    const id = await taskIn('watch', ['planning']);
    const run = await store.startRun({ taskId: id, role: 'plan', runner: 'claude-code', startedAt: ago(1) });
    const bare = (await runFeed(deps, id, run, 0))!;
    assert.deepEqual([bare.recorded, bare.events, bare.run.endedAt], [false, [], null]);
    assert.equal((await taskRows(deps)).find((r) => r.id === id)!.liveRun, run);
    const file = runEventsFile(path.join(projectWorkspace(deps.service.cfg, 'web'), 'tasks', String(id), 'runs'), run);
    const rec = new RunRecorder(file);
    rec.add({ type: 'say', text: 'hello' });
    const first = (await runFeed(deps, id, run, 0))!;
    assert.equal(first.recorded, true);
    assert.equal(first.events.length, 1);
    assert.deepEqual((await runFeed(deps, id, run, first.next))!.events, []);
    await store.finishRun(run, { exitCode: 0, ok: true, summary: 'ok', usage: { costUsd: 0.2, inputTokens: 1, outputTokens: 2 }, transcriptPath: '/x.log' });
    const done = (await runFeed(deps, id, run, 0))!.run;
    assert.deepEqual([done.costUsd, done.tokens, done.logPath], [0.2, 3, '/x.log']);
    // Another task's run, and a test run, are not served.
    assert.equal(await runFeed(deps, id + 1, run, 0), null);
    const tests = await store.startRun({ taskId: id, role: 'test', runner: 'docker', startedAt: ago(1) });
    assert.equal(await runFeed(deps, id, tests, 0), null);
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  });

  it('a task closed by hand with an unmerged PR does not read as merged', async () => {
    const id = await taskIn('closed', ['planning']);
    await store.transition(id, ['planning'], 'done', { prNumber: 9 }, { type: 'task.done', payload: { by: 'me@x.com' } });
    await ledger.recordOutcome({ project: 'web', prNumber: 9, state: 'closed', approvals: 0, changesRequested: 0, reverted: false } as any);
    const d = (await taskDetail(deps, id, null))!;
    assert.equal(d.pr!.state, 'closed');
    assert.equal(d.pr!.mergedBy, undefined);
    assert.equal((await taskRows(deps, 'web')).find((r) => r.id === id)!.mergedBy, undefined);
    const merged = await taskIn('merged', ['planning']);
    await store.transition(merged, ['planning'], 'done', { prNumber: 10 }, { type: 'task.done', payload: { by: 'github', pr: 10 } });
    assert.equal((await taskDetail(deps, merged, null))!.pr!.state, 'merged');
    assert.equal((await taskRows(deps, 'web')).find((r) => r.id === merged)!.mergedBy, 'person');
  });

  it('task detail falls back to the stored checks when GitHub cannot be read', async () => {
    const id = await taskIn('pr', ['planning']);
    await store.update(id, { prNumber: 7, prUrl: 'https://github.com/o/web/pull/7' });
    await ledger.recordDecision({
      project: 'web', prNumber: 7, headSha: 'h7', baseSha: 'b', policyHash: 'p', policySource: 's', mode: 'observe',
      deterministicTier: 'low', finalTier: 'low', verdict: 'needs_human', reasons: [], tripwires: [], llm: null,
      facts: { ...prFacts([file('a.ts')], { number: 7, title: 'PR 7' }), checks: 'failure' },
    } as any);
    (deps.service as any).checkRunsFor = async () => null;
    let pr = (await taskDetail(deps, id, null))!.pr!;
    assert.equal(pr.number, 7);
    assert.equal(pr.checksLive, false);
    assert.deepEqual(pr.checks, []);
    assert.equal(pr.combined, 'failure');
    assert.deepEqual(pr.files.map((f) => f.path), ['a.ts']);
    assert.deepEqual(pr.gate, { tier: 'low', verdict: 'needs_human' });
    (deps.service as any).checkRunsFor = async (_p: string, sha: string) => (sha === 'h7' ? [{ name: 'test', state: 'success' }] : null);
    pr = (await taskDetail(deps, id, null))!.pr!;
    assert.equal(pr.checksLive, true);
    assert.deepEqual(pr.checks, [{ name: 'test', state: 'success' }]);
  });

  it('finds the task behind an address by its number, or by its id for an address saved before numbers', async () => {
    const id = await taskIn('a', ['planning']);
    assert.deepEqual(await taskAt(deps, 'web', 1), { id });
    await ledger.db.query('UPDATE tasks SET num = 7 WHERE id = $1', [id]);
    assert.deepEqual(await taskAt(deps, 'web', 7), { id });
    assert.deepEqual(await taskAt(deps, 'web', id), { id });
    assert.equal(await taskAt(deps, 'web', 99), null);
    assert.equal(await taskAt(deps, 'other', 7), null);
  });

  it('task list rows carry how long they took and who merged them', async () => {
    const a = await taskIn('a', ['planning']);
    const b = await taskIn('b', ['planning']);
    const c = await taskIn('c', ['planning']);
    await store.transition(a, ['planning'], 'done', { prNumber: 1 }, { type: 't' });
    await store.transition(b, ['planning'], 'done', { prNumber: 2 }, { type: 't' });
    await new EnforceState(ledger, {}).markAuto('web', 1, 'merged');
    await ledger.recordOutcome({ project: 'web', prNumber: 2, state: 'merged', approvals: 1, changesRequested: 0, reverted: false } as any);
    await ledger.db.query('UPDATE tasks SET created_at = $1, updated_at = $2 WHERE id IN ($3, $4)', [ago(60), ago(20), a, b]);
    await ledger.db.query('UPDATE tasks SET created_at = $1 WHERE id = $2', [ago(30), c]);
    await reverts.start({ project: 'web', pr: 1, title: 'PR 1', mergeSha: 'm1', beforeSha: 'b1', mergedAt: ago(20), auto: true } as any);
    await reverts.update('web', 1, { status: 'reverted' as any });
    const rows = await taskRows(deps, 'web');
    const by = (id: number) => rows.find((r) => r.id === id)!;
    assert.equal(by(a).mergedBy, 'factory');
    assert.equal(by(b).mergedBy, 'person');
    assert.equal(by(c).mergedBy, undefined);
    assert.equal(by(a).elapsedMs, 40 * 60_000);
    assert.equal(by(c).elapsedMs, 30 * 60_000);
    assert.deepEqual(by(a).watch, { status: 'reverted' });
    assert.equal(by(b).watch, null);
    assert.equal((await taskRows(deps)).length, 3);
  });

  it('task list rows carry the agents\' time and the size of the pull request as the gate last judged it', async () => {
    const id = await taskIn('sized', ['planning']);
    const bare = await taskIn('bare', ['planning']);
    const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
    const done = { exitCode: 0, ok: true, summary: '', usage: null, transcriptPath: null };
    // Two agent runs of 4 and 6 minutes, a test run that is Masna's own check, and a build still going for 2 minutes.
    for (const [role, from, to] of [['plan', 30, 26], ['build', 25, 19], ['test', 19, 10]] as const) {
      const run = await store.startRun({ taskId: id, role, runner: 'claude-code', startedAt: at(from) });
      await store.finishRun(run, done);
      await ledger.db.query('UPDATE agent_runs SET ended_at = $1 WHERE id = $2', [at(to), run]);
    }
    await store.startRun({ taskId: id, role: 'fix', runner: 'claude-code', startedAt: at(2) });
    await store.transition(id, ['planning'], 'pr_open', { prNumber: 9 }, { type: 't' });
    await ledger.recordDecision({
      project: 'web', prNumber: 9, headSha: 'h9', baseSha: 'b', policyHash: 'p', policySource: 's', mode: 'observe',
      deterministicTier: 'low', finalTier: 'low', verdict: 'needs_human' as any, reasons: [], tripwires: [], llm: null,
      facts: prFacts([file('a.ts', 10, 2), file('b.ts', 30, 0)], { number: 9, title: 'PR 9' }),
    } as any);
    const rows = await taskRows(deps, 'web');
    const row = rows.find((r) => r.id === id)!;
    assert.equal(row.agentMs, 12 * 60_000);
    assert.deepEqual(row.changes, { files: 2, additions: 40, deletions: 2 });
    const none = rows.find((r) => r.id === bare)!;
    assert.equal('agentMs' in none, false, 'no agent ran');
    assert.equal('changes' in none, false, 'no pull request was judged');
  });

  it('agent time skips runs that were cut off and counts a running one up to now', () => {
    const run = (o: Partial<AgentRun>): AgentRun => ({ id: 1, taskId: 1, role: 'build', runner: 'claude-code', startedAt: new Date(NOW - 600_000).toISOString(), endedAt: null, exitCode: null, ok: false, summary: '', usage: null, transcriptPath: null, ...o });
    assert.equal(agentTimeOf([], NOW), null);
    assert.equal(agentTimeOf([run({ role: 'ci' })], NOW), null);
    assert.equal(agentTimeOf([run({})], NOW), 600_000);
    assert.equal(agentTimeOf([run({ stopped: true }), run({ endedAt: new Date(NOW - 300_000).toISOString() })], NOW), 300_000);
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

  it('settingsView says whether the Linear key is there, never what it is', async () => {
    assert.deepEqual((await settingsView({ ...deps, env: {} }, 'web'))!.linearKey, { env: 'LINEAR_API_KEY', set: false });
    const v = (await settingsView({ ...deps, env: { LINEAR_API_KEY: 'lin_secret' } }, 'web'))!;
    assert.deepEqual(v.linearKey, { env: 'LINEAR_API_KEY', set: true });
    assert.ok(!JSON.stringify(v).includes('lin_secret'));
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

  it('task detail names each finding, says which the person set aside, and what may be asked', async () => {
    const findings = [{ severity: 'minor' as const, priority: 3 as const, file: 'src/a.ts', message: 'An empty export writes no header row.' }, { severity: 'minor' as const, message: 'The file name has no date.' }];
    const t = await taskIn('open', ['planning', 'pr_open'], { findings, prNumber: 9, branch: 'masna/9-open' });
    const key = findingKey(findings[1]);
    await store.setCursor(dismissedKey(t), JSON.stringify([{ key, by: 'me@example.com', at: '2026-12-26T10:00:00.000Z', message: findings[1].message }]));
    const d = (await taskDetail(deps, t, 'me@example.com'))!;
    assert.deepEqual(d.task.findings.map((f) => [f.key, f.dismissed]), [[findingKey(findings[0]), undefined], [key, { by: 'me@example.com', at: '2026-12-26T10:00:00.000Z' }]]);
    assert.match(d.task.findings[0].key!, /^[0-9a-f]{16}$/);
    assert.deepEqual(d.asks, { fix: null, dismiss: null, hint: 'Only a stuck task takes a hint.', accept: null, moreRounds: null });
    // Nobody known: every ask says so, as approving a plan does.
    const anon = (await taskDetail(deps, t, null))!.asks;
    assert.deepEqual([anon.fix, anon.dismiss], ['Set MASNA_USER to your email to ask here.', 'Set MASNA_USER to your email to ask here.']);
    assert.equal(anon.hint, 'Only a stuck task takes a hint.', "what the task's own state forbids is said first");
    assert.deepEqual((await store.get(t))!.findings, findings, 'the stored findings are not changed by being read');
  });

  it('a failed poll shows in health instead of a stale checked time', async () => {
    const host = new FakeHost();
    host.files.set('main:.masna/policy.yml', examplePolicyText);
    host.listPullRequests = async () => {
      throw new Error('GitHub 401 GET /repos/acme/web/pulls: Bad credentials');
    };
    const cfg: FactoryConfig = { home: fs.mkdtempSync(path.join(os.tmpdir(), 'views-')), deployment: 'individual', projects: [project('web')] };
    const service = new FactoryService(cfg, ledger, { hostFor: () => host, classifier: () => null, log: () => {} });
    await service.poll();
    const h = await healthOf({ service, spend: new SpendStore(ledger.db) }, cfg.projects[0]);
    assert.equal(h.poll?.ok, false);
    assert.match(h.poll?.error ?? '', /Bad credentials/);
  });

  it('spendView totals the month by project, kind and task; an empty month has no rows', async () => {
    const empty = (await spendView(deps, 'web')).summary;
    assert.equal(empty.total.calls, 0);
    assert.equal(empty.total.usd, 0);
    assert.deepEqual(empty.byTask, []);
    assert.deepEqual(Object.keys(empty.bySource), []);
    const t = await taskIn('spent on', ['planning']);
    const at = new Date(NOW - 60_000).toISOString();
    await deps.spend.record({ project: 'web', source: 'risk_check', runner: 'anthropic-api', costUsd: 0.02, at } as any);
    await deps.spend.record({ project: 'web', taskId: t, source: 'build', runner: 'claude', costUsd: 1.5, at, runId: 1 } as any);
    const v = await spendView(deps, 'web');
    assert.equal(v.project, 'web');
    assert.deepEqual(Object.keys(v.summary.bySource).sort(), ['build', 'risk_check']);
    assert.equal(v.summary.byTask.length, 1);
    assert.equal(v.summary.byTask[0].taskId, t);
    assert.equal(v.summary.months.length, 6);
    assert.ok(Math.abs(v.summary.total.usd - 1.52) < 1e-9);
  });

  it('prDetail carries the after-merge watch; settingsView lists the reverts', async () => {
    await decide(9, 'would_auto_merge');
    await watch(9, 'revert_open', ago(5));
    const d = (await prDetail(deps, 'web', 9))!;
    assert.equal(d.watch?.status, 'revert_open');
    const v = (await settingsView(deps, 'web'))!;
    assert.ok(v.reverts.some((w) => w.pr === 9 && w.status === 'revert_open'));
  });

  it('taskDetail says who may approve, and why approving here is not possible', async () => {
    const t = await taskIn('approve me', ['planning', 'plan_review'], { plan: 'p', planHash: 'h' });
    const solo = (await taskDetail(deps, t, null))!;
    assert.equal(solo.canApproveHere, false);
    assert.match(solo.approveNote, /MASNA_USER/);
    assert.equal((await taskDetail(deps, t, 'me@example.com'))!.canApproveHere, true);
    const teamCfg: FactoryConfig = { ...deps.service.cfg, deployment: 'team' };
    const team = new FactoryService(teamCfg, ledger, { log: () => {}, tasks: { store, pipeline: { testView: async () => null, asksFor: async () => ({ fix: null, dismiss: null, hint: 'Only a stuck task takes a hint.', moreRounds: null }) } as any, trackerFor: () => null } });
    const d = (await taskDetail({ ...deps, service: team }, t, 'me@example.com'))!;
    assert.equal(d.canApproveHere, false);
    assert.match(d.approveNote, /Linear/);
  });

  it('taskDetail names the approvers from the kept policy, without waiting for GitHub', async () => {
    const host = new FakeHost();
    host.files.set('main:.masna/policy.yml', 'version: 1\npeople:\n  sara: { github: sara-x }\napprovals:\n  - paths: ["src/auth/**"]\n    approvers: [sara]\n');
    deps.service.hostOf = () => host;
    const t = await taskIn('guarded plan', ['planning', 'plan_review'], { plan: 'p', planHash: 'h', planFiles: ['src/auth/login.ts'] });
    assert.deepEqual((await taskDetail(deps, t, null))!.need, ['sara']);
    // GitHub stops answering: the page still opens at once.
    host.getDefaultBranch = () => new Promise(() => {});
    host.readFile = () => new Promise(() => {});
    const started = Date.now();
    assert.deepEqual((await taskDetail(deps, t, null))!.need, ['sara']);
    assert.ok(Date.now() - started < 500);
  });

  it('taskDetail never says anyone may approve when the policy cannot be read', async () => {
    const host = new FakeHost();
    host.readFile = async () => {
      throw new Error('GitHub 404 for /repos/acme/web');
    };
    deps.service.hostOf = () => host;
    const t = await taskIn('no policy', ['planning', 'plan_review'], { plan: 'p', planHash: 'h', planFiles: ['src/a.ts'] });
    assert.deepEqual((await taskDetail(deps, t, null))!.need, { error: 'GitHub 404 for /repos/acme/web' });
  });

  it('PR list rows carry reasons, task and CI', async () => {
    await decide(4, 'needs_human', 'PR 4', ['tier high from db/m.sql (no rule matched → default)', 'tripwire: database'], ['database:db/m.sql']);
    const id = await taskIn('t', ['planning'], { prNumber: 4 });
    (deps.service as any).checkRunsFor = async () => [{ name: 'ci', state: 'failure' }];
    (deps.service as any).tripwireReasons = async () => ({ database: 'schema changes' });
    const v = (await prList(deps, 'web', 'all'))!;
    const row = v.rows.find((r) => r.decision.prNumber === 4)!;
    assert.equal(row.taskId, id);
    assert.equal(row.ci, 'failing');
    assert.equal(row.ciLive, true);
    assert.deepEqual(row.reasons[0], { id: 'database', detail: 'db/m.sql', text: 'schema changes' });
    const detail = (await prDetail(deps, 'web', 4))!;
    assert.equal(detail.taskId, id);
    assert.equal(detail.reasons[0].id, 'database');
  });

  it('PR list falls back to the recorded verdict when checks are unavailable', async () => {
    await decide(1, 'blocked');
    await decide(2, 'pending');
    await decide(3, 'needs_human');
    (deps.service as any).checkRunsFor = async () => null;
    const v = (await prList(deps, 'web', 'all'))!;
    const ci = (n: number) => v.rows.find((r) => r.decision.prNumber === n)!;
    assert.deepEqual([ci(1).ci, ci(1).ciLive], ['failing', false]);
    assert.equal(ci(2).ci, 'running');
    assert.equal(ci(3).ci, null);
  });

  it('PR list still loads when the policy cannot be read', async () => {
    await decide(4, 'needs_human', 'PR 4', [], ['database:db/m.sql']);
    (deps.service as any).checkRunsFor = async () => null;
    const v = (await prList(deps, 'web', 'all'))!;
    assert.deepEqual(v.rows[0].reasons, [{ id: 'database', detail: 'db/m.sql' }]);
  });

  it('PR list filters, counts, and old filter names', async () => {
    await decide(1, 'needs_human');
    await decide(2, 'would_auto_merge');
    await decide(3, 'blocked');
    await decide(4, 'needs_human');
    await decide(5, 'needs_human');
    await ledger.recordOutcome({ project: 'web', prNumber: 4, state: 'merged', mergedAt: ago(2 * 24 * 60), approvals: 1, changesRequested: 0, reverted: false });
    await ledger.recordOutcome({ project: 'web', prNumber: 5, state: 'merged', mergedAt: ago(10 * 24 * 60), approvals: 1, changesRequested: 0, reverted: false });
    (deps.service as any).checkRunsFor = async () => null;
    // Not in enforce mode with the tier on, so the factory merges nothing: PR 2 waits for a person too.
    const v = (await prList(deps, 'web', 'needs_you'))!;
    assert.deepEqual(v.counts, { open: 3, needs_you: 2, auto_merging: 0, ci_failing: 1, merged_7d: 1, all: 5 });
    assert.deepEqual(v.rows.map((r) => r.decision.prNumber), [2, 1]);
    (deps.service.project('web') as any).mode = 'enforce';
    (deps.service as any).enforce = { state: { tiersOn: async () => new Set(['low']), killed: async () => ({ on: false }), approval: async () => null, refusal: async () => null } };
    assert.deepEqual((await prList(deps, 'web', 'needs_you'))!.counts, { open: 3, needs_you: 1, auto_merging: 1, ci_failing: 1, merged_7d: 1, all: 5 });
    (deps.service as any).enforce = { state: { tiersOn: async () => new Set(['low']), killed: async () => ({ on: true }), approval: async () => null, refusal: async () => null } };
    assert.equal((await prList(deps, 'web', 'needs_you'))!.counts.needs_you, 2, 'the kill switch sends it back to a person');
    assert.equal((await prList(deps, 'web', 'bogus'))!.filter, 'open', 'every open PR by default');
    assert.deepEqual((await prList(deps, 'web', 'open'))!.rows.map((r) => r.decision.prNumber), [3, 2, 1]);
    assert.equal((await prList(deps, 'web', 'needs_human'))!.filter, 'needs_you');
    assert.equal((await prList(deps, 'web', 'would_auto_merge'))!.filter, 'auto_merging');
    assert.equal((await prList(deps, 'web', 'blocked'))!.filter, 'ci_failing');
    assert.equal((await prList(deps, 'web', 'pending'))!.filter, 'open');
    assert.deepEqual((await prList(deps, 'web', 'merged_7d'))!.rows.map((r) => r.decision.prNumber), [4]);
  });

  it('a PR you approved is merging, not waiting for you, until GitHub refuses for good', async () => {
    await decide(1, 'needs_human');
    await decide(2, 'needs_human');
    let refusal: { sha: string; message: string; tries: number; retrying: boolean } | null = null;
    (deps.service as any).enforce = { state: { tiersOn: async () => new Set(), killed: async () => ({ on: false }), approval: async (_: string, pr: number) => (pr === 1 ? { sha: 'h1', by: 'me', at: ago(0) } : null), refusal: async (_: string, pr: number) => (pr === 1 ? refusal : null) } };
    const seen = async () => {
      const list = (await prList(deps, 'web', 'all'))!;
      const items = (await orchestration(deps, 'web'))!.items;
      return { approved: list.rows.find((r) => r.decision.prNumber === 1)!.approved, needsYou: list.counts.needs_you, signal: items.find((i) => i.id === 'pr:1')!.signal };
    };
    assert.deepEqual(await seen(), { approved: true, needsYou: 1, signal: 'running' });
    refusal = { sha: 'h1', message: 'busy', tries: 1, retrying: true };
    assert.deepEqual(await seen(), { approved: true, needsYou: 1, signal: 'running' });
    refusal = { sha: 'h1', message: 'conflict', tries: 4, retrying: false };
    assert.deepEqual(await seen(), { approved: false, needsYou: 2, signal: 'needs_person' });
  });

  it('PR views say when an enforced project lists no CI', async () => {
    await decide(1, 'needs_human');
    (deps.service as any).checkRunsFor = async () => [];
    const both = async () => [(await prList(deps, 'web', 'all'))!.rows[0].ciUnlisted, (await prDetail(deps, 'web', 1))!.ciUnlisted];
    assert.deepEqual(await both(), [false, false], 'observe mode: Masna does not merge, so it needs no list');
    const p = deps.service.project('web') as any;
    p.mode = 'enforce';
    (deps.service as any).enforce = { state: { tiersOn: async () => new Set(), killed: async () => ({ on: false }), approval: async () => null, refusal: async () => null } };
    assert.deepEqual(await both(), [true, true]);
    p.enforce = { ciChecks: ['test'] };
    assert.deepEqual(await both(), [false, false]);
  });

  it('PR list says a commit has no checks when GitHub lists none', async () => {
    await decide(1, 'blocked');
    (deps.service as any).checkRunsFor = async () => [];
    const v = (await prList(deps, 'web', 'all'))!;
    assert.deepEqual([v.rows[0].ci, v.rows[0].ciLive], [null, true]);
  });

  it('words every event the engine writes, never the raw type', () => {
    const t = (type: string, payload: Record<string, unknown> = {}) => eventText({ seq: 1, ts: '', project: 'web', type, payload, hash: '' } as any);
    assert.equal(t('enforce.merged', { pr: 4 }), 'PR #4 merged by Masna');
    assert.equal(t('enforce.merge_refused', { pr: 4 }), 'PR #4: GitHub refused the merge');
    assert.equal(t('enforce.enqueued', { pr: 4 }), 'PR #4 added to the merge queue');
    assert.equal(t('enforce.auto_merge_enabled', { pr: 4 }), 'PR #4: GitHub auto-merge turned on');
    assert.equal(t('enforce.disarmed', { pr: 4 }), 'PR #4 taken out of auto-merge');
    assert.equal(t('enforce.branch_updated', { pr: 4 }), 'PR #4: branch updated');
    assert.equal(t('enforce.drop_back', { tier: 'low', pr: 4 }), 'Low risk sent back to a person after PR #4');
    assert.equal(t('task.unprotected_push'), 'Pushed without branch protection');
    assert.equal(t('task.adopted'), 'Existing branch adopted');
    assert.equal(t('task.linked'), 'Linked to Linear');
    assert.equal(t('task.synced'), 'Synced from Linear');
    assert.equal(t('task.plan_stale'), 'Plan out of date');
    assert.equal(t('task.pr_after_cancel', { pr: 9 }), 'PR #9 opened after cancel');
  });

  it('a PR story finds its events behind many unrelated ones, keeping the newest', async () => {
    for (let i = 0; i < 5100; i++) await ledger.recordEvent('web', 'gate.decision', { pr: 100, sha: 'f7f7' });
    for (let i = 0; i < 3; i++) await ledger.recordEvent('web', 'gate.decision', { pr: 7, n: i });
    const v = await ledgerView(deps, 'web', { pr: 7 });
    assert.deepEqual(v.events.map((e) => (e.payload as { n: number }).n), [0, 1, 2]);
  });

  it('ledger view filters one story, oldest first, and refuses a PR filter without a project', async () => {
    await ledger.recordEvent('web', 'task.created', { task: 3 });
    await ledger.recordEvent('web', 'task.created', { task: 4 });
    await ledger.recordEvent('web', 'task.planning', { task: 3 });
    await ledger.recordEvent('web', 'gate.decision', { pr: 9 });
    await ledger.recordEvent('web', 'pr.outcome', { prNumber: 9 });
    await ledger.recordEvent('web', 'gate.decision', { pr: 90 });
    const t = await ledgerView(deps, 'web', { task: 3 });
    assert.deepEqual(t.events.map((e) => e.type), ['task.created', 'task.planning']);
    assert.deepEqual(t.filter, { task: 3 });
    const p = await ledgerView(deps, 'web', { pr: 9 });
    assert.deepEqual(p.events.map((e) => e.type), ['gate.decision', 'pr.outcome']);
    const bad = await ledgerView(deps, undefined, { pr: 9 });
    assert.equal(bad.filter, null);
    assert.equal(bad.filterError, 'Pick a project to filter by PR.');
    assert.equal(bad.events.length, 6);
  });
  it('pipeline: a task being fixed sits on the step that is fixing it', () => {
    const at = (findings: object[], state = 'fixing') => stageOfTask({ state, resumeState: null, findings } as any);
    assert.equal(at([{ severity: 4 }]), 'fix', 'what the checks found');
    assert.equal(at([{ ci: true }]), 'ci-fixes');
    assert.equal(at([{ conflict: true }]), 'conflicts');
    assert.equal(at([{ author: 'someone' }]), 'pr-fixes');
    assert.equal(at([], 'building'), 'build');
  });
  it('pipeline: every stage with its settings, what is there now, and the last 30 days', async () => {
    const host = new FakeHost();
    host.files.set('main:.masna/policy.yml', examplePolicyText);
    const cfg: FactoryConfig = { home: fs.mkdtempSync(path.join(os.tmpdir(), 'views-')), deployment: 'individual', projects: [project('web', { pipeline: true }), project('api')] };
    const service = new FactoryService(cfg, ledger, { hostFor: () => host, classifier: () => null, log: () => {}, tasks: { store, pipeline: {} as any, trackerFor: () => null } });
    const d: ApiDeps = { service, spend: new SpendStore(ledger.db) };
    await taskIn('needs approval', ['planning', 'plan_review'], { plan: 'p', planHash: 'h' });
    await taskIn('stuck building', ['planning', 'plan_review', 'approved', 'building', 'stuck'], { resumeState: 'building', stuckReason: 'tests fail' });
    const run = await store.startRun({ taskId: 1, role: 'plan', runner: 'claude-code', startedAt: new Date(Date.now() - 60_000).toISOString() });
    await store.finishRun(run, { exitCode: 0, ok: true, summary: 'ok', usage: null, transcriptPath: null });
    await decide(7, 'needs_human');
    await decide(8, 'pending');

    const v = (await pipelineView(d, 'web'))!;
    assert.deepEqual(v.stages.map((s) => s.id), ['request', 'plan', 'approve', 'write-tests', 'build', 'tests', 'local-ci', 'visual', 'review', 'specialists', 'challenge', 'fix', 'pr', 'pr-fixes', 'conflicts', 'ci-fixes', 'own-pr-review', 'gate', 'merge', 'watch']);
    assert.equal(v.pipelineOn, true);
    assert.deepEqual(['challenge', 'pr-fixes', 'own-pr-review'].map((id) => v.stages.find((s) => s.id === id)!.on), [false, false, false], 'Standard has none of the optional steps');
    const st = (id: string) => v.stages.find((s) => s.id === id)!;
    assert.equal(st('request').stats.runs, 2);
    assert.deepEqual(st('approve').now.map((i) => i.title), ['needs approval']);
    assert.equal(st('build').now[0].stuck, 'tests fail', 'a stuck task sits where it will resume');
    assert.equal(st('plan').stats.runs, 1);
    assert.equal(st('plan').actor, 'agent');
    assert.ok(st('build').config.some((c) => c.label === 'Agents at once' && c.edit === '/settings#workers'));
    assert.ok(st('gate').config.some((c) => c.label === 'Rules' && c.edit === 'policy'));
    assert.deepEqual(st('gate').now.map((i) => i.ref), [8], 'waiting for CI');
    assert.deepEqual(st('merge').now.map((i) => i.ref), [7], 'waiting for a person');
    assert.equal(st('merge').on, false, 'observe mode merges nothing');
    assert.match(st('merge').off!, /observe mode/);
    assert.equal(st('watch').on, false);

    assert.equal(v.workflow?.name, 'Standard');
    assert.equal(v.workflow?.lockedBy.length, 1, 'the task waiting for approval holds the workflow');
    assert.match(v.workflow!.lockReason!, /needs approval \(plan review\)/);
    assert.equal(v.workflow?.presets.length, 4);
    assert.deepEqual(v.workflow?.builtinSpecialists.map((x) => x.id), ['security', 'edge-cases', 'simplicity', 'tests', 'ux']);
    assert.deepEqual(v.workflow?.policySpecialists, { byTier: {}, byPath: [], custom: {} });
    assert.equal(st('specialists').on, false, 'nothing asks for one');
    host.files.set('main:.masna/policy.yml', `${examplePolicyText}\nreview_lenses:\n  by_tier: { high: [security] }\n  by_path: { "db/**": [tests] }\n`);
    await service.kept.forget('policy:acme/web:.masna/policy.yml');
    assert.deepEqual((await pipelineView(d, 'web'))!.workflow!.policySpecialists, { byTier: { high: ['security'] }, byPath: [{ glob: 'db/**', lenses: ['tests'] }], custom: {} });
    assert.equal((await pipelineView(d, 'web'))!.stages.find((s) => s.id === 'specialists')!.on, true);
    host.files.set('main:.masna/policy.yml', 'version: 9');
    await service.kept.forget('policy:acme/web:.masna/policy.yml');
    assert.equal((await pipelineView(d, 'web'))!.workflow!.policySpecialists, null, 'unreadable: the editor says so instead of showing none');
    host.files.set('main:.masna/policy.yml', examplePolicyText);
    assert.ok(v.workflow?.stages.find((s) => s.id === 'gate')!.locked);
    assert.ok(st('approve').config.some((c) => c.label === 'Plan approval' && c.value === 'always wait for a person'));
    assert.ok(st('review').config.some((c) => c.label === 'Fix rounds' && c.value.startsWith('2,')));

    cfg.projects[0].workflow = { preset: 'fast', overrides: { fixRounds: 3 } };
    const fast = (await pipelineView(d, 'web'))!;
    assert.deepEqual([fast.workflow?.name, fast.workflow?.customized], ['Fast', ['fixRounds']]);
    assert.ok(fast.stages.find((s) => s.id === 'review')!.config.some((c) => c.label === 'Fix rounds' && c.value.startsWith('3,')));
    assert.match(fast.stages.find((s) => s.id === 'approve')!.does, /low risk/);
    cfg.projects[0].workflow = { preset: 'review-only', overrides: {} };
    const ro = (await pipelineView(d, 'web'))!;
    assert.ok(ro.stages.filter((s) => s.path === 'task').every((s) => !s.on && /does not build tasks/.test(s.off!)));
    assert.ok(ro.stages.find((s) => s.id === 'gate')!.on !== undefined);
    assert.equal(ro.stages.find((s) => s.id === 'own-pr-review')!.on, true);
    cfg.projects[0].workflow = { preset: 'careful', overrides: {} };
    const careful = (await pipelineView(d, 'web'))!;
    assert.deepEqual(['challenge', 'pr-fixes'].map((id) => careful.stages.find((s) => s.id === id)!.on), [true, true]);
    assert.match(careful.stages.find((s) => s.id === 'challenge')!.does, /Codex/);
    delete cfg.projects[0].workflow;

    const plain = (await pipelineView(d, 'api'))!;
    assert.ok(plain.stages.filter((s) => s.path === 'task').every((s) => !s.on && /pipeline is off/.test(s.off!)));
    assert.equal(await pipelineView(d, 'nope'), null);
  });
});
