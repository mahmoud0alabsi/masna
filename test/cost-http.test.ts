import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type { FactoryConfig } from '../src/config.ts';
import { currentMonth, shiftMonth, SpendStore } from '../src/cost/spend.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { createServer } from '../src/server.ts';
import { FactoryService } from '../src/service.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { FakeHost, project } from './helpers.ts';

describe('dashboard: spend', () => {
  const servers: Server[] = [];
  let base = '';
  let emptyBase = '';
  let taskId = 0;

  before(async () => {
    const listen = async (s: Server) => {
      await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
      servers.push(s);
      return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    };
    const cfg: FactoryConfig = { home: '/tmp', deployment: 'individual', projects: [project('web'), project('api')] };
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const t = await new TaskStore(ledger).create({ project: 'web', source: 'dashboard', title: 'Add <dark> mode', body: '' });
    taskId = t.id;
    const spend = new SpendStore(ledger.db);
    const now = new Date().toISOString();
    await spend.record({ project: 'web', taskId, source: 'build', runner: 'claude', costUsd: 3.5, at: now });
    await spend.record({ project: 'web', taskId, source: 'review', runner: 'codex', inputTokens: 1000, outputTokens: 500, at: now });
    await spend.record({ project: 'web', source: 'risk_check', runner: 'anthropic-api', costUsd: 0.25, prNumber: 4, at: now });
    await spend.record({ project: 'web', source: 'build', runner: 'claude', costUsd: 7, at: `${shiftMonth(currentMonth(), -1)}-15T00:00:00Z` });
    await spend.record({ project: 'api', source: 'review', runner: 'codex', inputTokens: 200, outputTokens: 100, at: now });
    const host = new FakeHost();
    base = await listen(createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service: new FactoryService(cfg, ledger, { hostFor: () => host, log: () => {}, tasks: null }), dbKind: 'sqlite' }));
    const empty = await Ledger.open(new SqliteDb(':memory:'));
    emptyBase = await listen(createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service: new FactoryService(cfg, empty, { hostFor: () => host, log: () => {}, tasks: null }), dbKind: 'sqlite' }));
  });
  after(() => servers.forEach((s) => s.close()));

  const page = async (url: string) => (await fetch(url)).text();

  it('the overview shows spend this month per project', async () => {
    const html = await page(`${base}/`);
    assert.match(html, /Spend this month/);
    assert.match(html, /\$3\.75 \+ 1,500 tokens, price unknown/);
    assert.match(html, /300 tokens, price unknown/);
    assert.doesNotMatch(html, /\$0\.00 \+|>\$0\.00</, 'unpriced spend is never shown as $0.00');
  });

  it('the project page splits the month by kind and task, and shows 6 months', async () => {
    const html = await page(`${base}/projects/web`);
    assert.match(html, /Spend this month/);
    assert.match(html, /Risk check/);
    assert.match(html, /\$0\.25/);
    assert.match(html, new RegExp(`href="/tasks/${taskId}"`));
    assert.match(html, /Add &lt;dark&gt; mode/);
    const months = [...Array(6)].map((_, i) => shiftMonth(currentMonth(), i - 5));
    for (const m of months) assert.ok(html.includes(m), `month ${m} shown`);
    assert.match(html, /\$7\.00/, 'last month is in the 6-month row');
  });

  it('with no spend, the overview says so', async () => {
    assert.match(await page(`${emptyBase}/`), /No model spend recorded this month\./);
  });
});
