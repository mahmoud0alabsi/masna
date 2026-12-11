import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { currentMonth, SpendStore } from '../src/cost/spend.ts';
import { Ledger } from '../src/ledger.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { BACKENDS } from './helpers.ts';

for (const [name, open] of BACKENDS) {
  describe(`task store (${name})`, () => {
    const setup = async () => {
      const ledger = await Ledger.open(await open());
      return { ledger, store: new TaskStore(ledger) };
    };

    it('creates a task in state new with a task.created event', async () => {
      const { ledger, store } = await setup();
      const t = await store.create({ project: 'web', source: 'dashboard', title: 'Add dark mode', body: 'Please' });
      assert.equal(t.state, 'new');
      assert.equal(t.fixGrant, 2);
      assert.deepEqual(t.planFiles, []);
      const ev = await ledger.events({ project: 'web' });
      assert.equal(ev[0].type, 'task.created');
      assert.equal(ev[0].payload.task, t.id);
      assert.equal((await store.get(t.id))?.title, 'Add dark mode');
    });

    it('transitions only from the expected state, once', async () => {
      const { ledger, store } = await setup();
      const t = await store.create({ project: 'web', source: 'linear', title: 'x', body: '', linearId: 'L1', linearKey: 'ENG-1' });
      const a = await store.transition(t.id, ['new'], 'planning', { attempts: 0 }, { type: 'task.planning' });
      assert.equal(a?.state, 'planning');
      const b = await store.transition(t.id, ['new'], 'planning', {}, { type: 'task.planning' });
      assert.equal(b, null);
      const both = await Promise.all([
        store.transition(t.id, ['planning'], 'plan_review', { plan: 'p', planFiles: ['a.ts'] }, { type: 'task.planned' }),
        store.transition(t.id, ['planning'], 'plan_review', { plan: 'p', planFiles: ['a.ts'] }, { type: 'task.planned' }),
      ]);
      assert.equal(both.filter(Boolean).length, 1);
      const got = await store.get(t.id);
      assert.deepEqual(got?.planFiles, ['a.ts']);
      assert.equal((await store.byLinearId('L1'))?.id, t.id);
      assert.equal((await ledger.verify()).ok, true);
      assert.equal((await ledger.events({ project: 'web' })).filter((e) => e.type === 'task.planned').length, 1);
    });

    it('a finished run records its spend, failed runs included; a run with no usage records nothing', async () => {
      const { store } = await setup();
      const t = await store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
      const a = await store.startRun({ taskId: t.id, role: 'build', runner: 'claude-code', startedAt: new Date().toISOString() });
      await store.finishRun(a, { exitCode: 1, ok: false, summary: 'boom', usage: { costUsd: 0.3 }, transcriptPath: null });
      const b = await store.startRun({ taskId: t.id, role: 'test', runner: 'docker', startedAt: new Date().toISOString() });
      await store.finishRun(b, { exitCode: 0, ok: true, summary: 'ok', usage: null, transcriptPath: null });
      const c = await store.startRun({ taskId: t.id, role: 'review', runner: 'codex', startedAt: new Date().toISOString() });
      await store.finishRun(c, { exitCode: 0, ok: true, summary: 'ok', usage: { inputTokens: 900, outputTokens: 100 }, transcriptPath: null });
      const s = await new SpendStore(store.ledger.db).summary(currentMonth(), 'web');
      assert.equal(s.total.calls, 2);
      assert.equal(s.bySource.build.usd, 0.3);
      assert.equal(s.bySource.review.unknownTokens, 1000);
      assert.equal(s.byTask[0].taskId, t.id);
      assert.equal(await new SpendStore(store.ledger.db).backfill(), 0, 'already recorded');
    });

    it('a spend write that fails never fails the run', async () => {
      const { store } = await setup();
      const t = await store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
      const id = await store.startRun({ taskId: t.id, role: 'build', runner: 'claude-code', startedAt: new Date().toISOString() });
      await store.ledger.db.query('DROP TABLE spend');
      await store.finishRun(id, { exitCode: 0, ok: true, summary: 'built', usage: { costUsd: 1 }, transcriptPath: null });
      assert.equal((await store.runs(t.id))[0].ok, true);
    });

    it('keeps plan steps, pages and deviations per task, empty by default', async () => {
      const { store } = await setup();
      const t = await store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
      assert.deepEqual(await store.extras(t.id), { planSteps: [], planPages: [], deviations: [] });
      await store.setExtras(t.id, { planSteps: ['a', 'b'], planPages: ['/'] });
      await store.setExtras(t.id, { deviations: [{ step: 2, reason: 'why' }] });
      assert.deepEqual(await store.extras(t.id), { planSteps: ['a', 'b'], planPages: ['/'], deviations: [{ step: 2, reason: 'why' }] });
    });

    it('records agent runs and cursors', async () => {
      const { store } = await setup();
      const t = await store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
      const id = await store.startRun({ taskId: t.id, role: 'plan', runner: 'claude-code', startedAt: new Date().toISOString() });
      await store.finishRun(id, { exitCode: 0, ok: true, summary: 'planned', usage: { costUsd: 0.12 }, transcriptPath: '/x' });
      const runs = await store.runs(t.id);
      assert.equal(runs[0].ok, true);
      assert.equal(runs[0].usage?.costUsd, 0.12);
      assert.equal(await store.getCursor('linear:web'), null);
      await store.setCursor('linear:web', '2026-12-11T00:00:00Z');
      await store.setCursor('linear:web', '2026-12-12T00:00:00Z');
      assert.equal(await store.getCursor('linear:web'), '2026-12-12T00:00:00Z');
      assert.equal((await store.list('web')).length, 1);
    });
  });
}
