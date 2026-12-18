import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { currentMonth, formatUsd, priceRow, SpendStore } from '../src/cost/spend.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { pgliteDb } from './helpers.ts';

describe('priceRow', () => {
  const prices = { m: { input: 3, output: 15 } };
  it('a reported cost wins over the table', () => {
    assert.deepEqual(priceRow({ project: 'web', source: 'build', runner: 'claude', model: 'm', inputTokens: 10, outputTokens: 10, costUsd: 1.25 }, prices), { usd: 1.25, priced: 'reported' });
  });
  it('prices tokens from the table', () => {
    assert.deepEqual(priceRow({ project: 'web', source: 'risk_check', runner: 'anthropic-api', model: 'm', inputTokens: 1_000_000, outputTokens: 500_000 }, prices), { usd: 10.5, priced: 'table' });
  });
  it('never guesses: unknown model or missing tokens is unknown', () => {
    assert.deepEqual(priceRow({ project: 'web', source: 'build', runner: 'codex', model: 'x', inputTokens: 1, outputTokens: 1 }, prices), { usd: null, priced: 'unknown' });
    assert.deepEqual(priceRow({ project: 'web', source: 'build', runner: 'codex', inputTokens: 1, outputTokens: 1 }, prices), { usd: null, priced: 'unknown' });
    assert.deepEqual(priceRow({ project: 'web', source: 'risk_check', runner: 'anthropic-api', model: 'm', inputTokens: 1 }, prices), { usd: null, priced: 'unknown' });
  });
  it('formats dollars and months', () => {
    assert.equal(formatUsd(1234.5), '$1,234.50');
    assert.equal(formatUsd(0.004), '$0.00');
    assert.equal(currentMonth(new Date('2026-12-31T23:59:00Z')), '2026-12');
  });
});

for (const [name, open] of [['sqlite', async () => new SqliteDb(':memory:')], ['postgres', pgliteDb]] as const) {
  describe(`SpendStore (${name})`, () => {
    const setup = async () => {
      const ledger = await Ledger.open(await open());
      return { ledger, spend: new SpendStore(ledger.db), tasks: new TaskStore(ledger) };
    };
    const prices = { m: { input: 3, output: 15 } };

    it('summary adds dollars and keeps unpriced tokens apart', async () => {
      const { spend } = await setup();
      const at = '2026-12-05T10:00:00Z';
      await spend.record({ project: 'web', source: 'build', runner: 'claude', costUsd: 1.25, at });
      await spend.record({ project: 'web', source: 'risk_check', runner: 'anthropic-api', model: 'm', inputTokens: 100_000, outputTokens: 10_000, at }, prices);
      await spend.record({ project: 'web', source: 'build', runner: 'codex', inputTokens: 1000, outputTokens: 500, at }, prices);
      await spend.record({ project: 'api', source: 'plan', runner: 'claude', costUsd: 2, at });
      const s = await spend.summary('2026-12');
      assert.equal(s.byProject.web.usd, 1.25 + 0.45);
      assert.equal(s.byProject.web.unknownTokens, 1500);
      assert.equal(s.byProject.web.unknownCalls, 1);
      assert.equal(s.byProject.web.calls, 3);
      assert.equal(s.total.calls, 4);
      assert.equal(s.total.usd, 3.7);
      assert.equal(s.bySource.risk_check.usd, 0.45);
      assert.equal(s.days.length, 31);
      assert.equal(s.days[4].day, '2026-12-05');
      assert.equal(s.days[4].total.calls, 4);
      assert.equal(s.days.filter((d) => d.total.calls).length, 1);
      const only = await spend.summary('2026-12', 'web');
      assert.equal(only.total.calls, 3);
      assert.deepEqual(Object.keys(only.byProject), ['web']);
    });

    it('months are UTC and the last 6 are zero-filled', async () => {
      const { spend } = await setup();
      await spend.record({ project: 'web', source: 'build', runner: 'claude', costUsd: 1, at: '2026-11-30T23:30:00Z' });
      await spend.record({ project: 'web', source: 'build', runner: 'claude', costUsd: 2, at: '2026-12-01T00:10:00Z' });
      await spend.record({ project: 'web', source: 'build', runner: 'claude', costUsd: 9, at: '2026-05-31T00:10:00Z' });
      const s = await spend.summary('2026-12');
      assert.deepEqual(s.months.map((m) => m.month), ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
      assert.equal(s.months[4].total.usd, 1);
      assert.equal(s.months[5].total.usd, 2);
      assert.equal(s.months[0].total.calls, 0);
      assert.equal(s.total.usd, 2);
      const jan = await spend.summary('2027-01');
      assert.deepEqual(jan.months.map((m) => m.month).slice(-2), ['2026-12', '2027-01']);
    });

    it('byTask lists tasks with their titles, most expensive first', async () => {
      const { spend, tasks } = await setup();
      const a = await tasks.create({ project: 'web', source: 'dashboard', title: 'Cheap', body: '' });
      const b = await tasks.create({ project: 'web', source: 'dashboard', title: 'Dear', body: '' });
      const at = '2026-12-02T00:00:00Z';
      await spend.record({ project: 'web', taskId: a.id, source: 'build', runner: 'claude', costUsd: 0.5, at });
      await spend.record({ project: 'web', taskId: b.id, source: 'build', runner: 'claude', costUsd: 3, at });
      await spend.record({ project: 'web', source: 'risk_check', runner: 'anthropic-api', costUsd: 1, at });
      const s = await spend.summary('2026-12');
      assert.deepEqual(s.byTask.map((t) => [t.taskId, t.title, t.total.usd]), [[b.id, 'Dear', 3], [a.id, 'Cheap', 0.5]]);
    });

    it('backfill copies agent runs that reported cost, once', async () => {
      const { spend, tasks } = await setup();
      const t = await tasks.create({ project: 'web', source: 'dashboard', title: 'T', body: '' });
      const run = await tasks.startRun({ taskId: t.id, role: 'build', runner: 'claude', startedAt: '2026-12-03T00:00:00Z' });
      await tasks.ledger.db.query('UPDATE agent_runs SET ended_at = $1, usage = $2 WHERE id = $3', ['2026-12-03T00:05:00Z', JSON.stringify({ costUsd: 0.4 }), run]);
      const empty = await tasks.startRun({ taskId: t.id, role: 'test', runner: 'docker', startedAt: '2026-12-03T00:00:00Z' });
      assert.ok(empty);
      assert.equal(await spend.backfill(), 1);
      assert.equal(await spend.backfill(), 0);
      const s = await spend.summary('2026-12');
      assert.equal(s.total.usd, 0.4);
      assert.equal(s.bySource.build.calls, 1);
      assert.equal(s.byModel.unknown.calls, 1, 'a run from before models were recorded');
    });

    it('counts spend by step and by model, with the step a shared fix role ran for', async () => {
      const { spend, tasks } = await setup();
      const t = await tasks.create({ project: 'web', source: 'dashboard', title: 'T', body: '' });
      const run = async (role: 'plan' | 'fix', usage: object) => {
        const id = await tasks.startRun({ taskId: t.id, role, runner: 'claude-code', startedAt: new Date().toISOString() });
        await tasks.finishRun(id, { exitCode: 0, ok: true, summary: '', usage, transcriptPath: null });
      };
      await run('plan', { costUsd: 1, model: 'claude-opus-5-5' });
      await run('fix', { costUsd: 0.25, model: 'claude-haiku-5-5', step: 'ci_fix' });
      await run('fix', { costUsd: 0.5, model: 'claude-sonnet-5-5' });
      const s = await spend.summary(new Date().toISOString().slice(0, 7));
      assert.deepEqual(Object.fromEntries(Object.entries(s.bySource).map(([k, v]) => [k, v.usd])), { plan: 1, ci_fix: 0.25, fix: 0.5 });
      assert.deepEqual(Object.fromEntries(Object.entries(s.byModel).map(([k, v]) => [k, v.usd])), { 'claude-opus-5-5': 1, 'claude-haiku-5-5': 0.25, 'claude-sonnet-5-5': 0.5 });
    });
  });
}
