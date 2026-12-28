import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import { ClaudeCodeRunner, Sandbox } from '../src/agents/runner.ts';
import type { FactoryConfig } from '../src/config.ts';
import { SpendStore } from '../src/cost/spend.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { claudeLimits, LimitStore } from '../src/limits.ts';
import { FactoryService } from '../src/service.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { usageView } from '../src/api/usage.ts';
import type { ApiDeps } from '../src/api/views.ts';
import { project } from './helpers.ts';

// The shape Claude Code 2.1 prints on a subscription, taken from a real run.
const event = (five: number, week: number) => JSON.stringify({
  type: 'rate_limit_event',
  rate_limit_info: {
    status: 'allowed', resetsAt: 1798495800, rateLimitType: 'five_hour',
    unifiedWindows: { five_hour: { utilization: five, resetsAt: 1798495800 }, seven_day: { utilization: week, resetsAt: 1798855200 } },
  },
});
const FIVE_RESET = new Date(1798495800_000).toISOString();
const WEEK_RESET = new Date(1798855200_000).toISOString();

describe('reading Claude plan limits', () => {
  it('reads both windows as whole percentages', () => {
    assert.deepEqual(claudeLimits(event(0.12, 0.29)), [
      { window: '5h', used: 12, resetsAt: FIVE_RESET },
      { window: 'week', used: 29, resetsAt: WEEK_RESET },
    ]);
  });

  it('reads the documented single-window shape, and a refusal with no figure as used up', () => {
    const line = (info: object) => JSON.stringify({ type: 'rate_limit_event', rate_limit_info: info });
    assert.deepEqual(claudeLimits(line({ status: 'allowed_warning', resetsAt: 1798855200, rateLimitType: 'seven_day', utilization: 0.8 })), [{ window: 'week', used: 80, resetsAt: WEEK_RESET }]);
    assert.deepEqual(claudeLimits(line({ status: 'rejected', resetsAt: 1798495800, rateLimitType: 'five_hour' })), [{ window: '5h', used: 100, resetsAt: FIVE_RESET }]);
  });

  it('gives nothing for other lines, junk and an event with no figure', () => {
    for (const line of ['', 'not json', '{"type":"result"}', '{"type":"rate_limit_event"}', JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', resetsAt: 1 } })]) {
      assert.deepEqual(claudeLimits(line), [], line);
    }
  });

  it('the Claude runner hands back the last reading of each window', async () => {
    const out = [event(0.1, 0.2), event(0.4, 0.3), JSON.stringify({ type: 'result', result: 'done', is_error: false })].join('\n') + '\n';
    const sandbox = new Sandbox(async (_cmd, _args, o) => {
      o?.onStdout?.(out);
      return { code: 0, stdout: out, stderr: '', timedOut: false };
    }, 'img');
    const r = await new ClaudeCodeRunner(sandbox, 'CLAUDE_CODE_OAUTH_TOKEN', {}).run({ role: 'plan', prompt: 'p', workdir: os.tmpdir(), timeoutMs: 1000, readOnly: true });
    assert.deepEqual(r.limits?.map((l) => [l.window, l.used]), [['5h', 40], ['week', 30]]);
  });
});

describe('the Usage view', () => {
  const NOW = Date.parse('2026-12-28T20:00:00Z');
  let deps: ApiDeps;
  let store: TaskStore;
  let limits: LimitStore;

  beforeEach(async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-usage-'));
    const cfg: FactoryConfig = { home, deployment: 'individual', projects: [project('web')] };
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const service = new FactoryService(cfg, ledger, { log: () => {} });
    store = new TaskStore(ledger);
    limits = new LimitStore(ledger.db);
    deps = { service, spend: new SpendStore(ledger.db), now: () => NOW, env: {} };
  });

  it('lists a configured agent with no reading yet', async () => {
    const [claude] = (await usageView(deps)).agents;
    assert.equal(claude.id, 'claude-code');
    assert.equal(claude.plan, 'subscription');
    assert.equal(claude.readAt, null);
    assert.deepEqual(claude.windows, []);
  });

  it('shows the latest reading of each window and this week’s history of the weekly one', async () => {
    const at = (h: number) => new Date(NOW - h * 3600_000).toISOString();
    const week = (used: number) => ({ window: 'week' as const, used, resetsAt: WEEK_RESET });
    // Belongs to the week before: the window it is from had another reset.
    await limits.record('claude-code', [{ window: 'week', used: 90, resetsAt: new Date(1798855200_000 - 7 * 86400_000).toISOString() }], at(200));
    await limits.record('claude-code', [week(10)], at(30));
    await limits.record('claude-code', [week(29), { window: '5h', used: 12, resetsAt: FIVE_RESET }], at(1));
    const [claude] = (await usageView(deps)).agents;
    assert.equal(claude.readAt, at(1));
    assert.deepEqual(claude.windows, [{ window: '5h', used: 12, resetsAt: FIVE_RESET }, { window: 'week', used: 29, resetsAt: WEEK_RESET }]);
    assert.deepEqual(claude.history, [{ at: at(30), used: 10 }, { at: at(1), used: 29 }]);
  });

  it('keeps what a finished run read, and counts the week’s runs and cost', async () => {
    const t = await store.create({ project: 'web', title: 'x', body: '', source: 'dashboard', requestedBy: 'me' } as never);
    const id = await store.startRun({ taskId: t.id, role: 'plan', runner: 'claude-code', startedAt: new Date(NOW).toISOString() });
    await store.finishRun(id, { exitCode: 0, ok: true, summary: '', usage: { costUsd: 0.5 }, transcriptPath: null, limits: [{ window: '5h', used: 7, resetsAt: FIVE_RESET }] });
    deps.now = () => Date.now() + 1000;
    const [claude] = (await usageView(deps)).agents;
    assert.deepEqual(claude.windows.map((w) => w.used), [7]);
    assert.deepEqual(claude.week, { runs: 1, usd: 0.5 });
  });

  it('lists the second reviewer’s agent only once its key is there, as it runs only then', async () => {
    deps.service.cfg.projects[0] = project('web', { pipeline: true });
    assert.deepEqual((await usageView(deps)).agents.map((x) => x.id), ['claude-code']);
    deps.env = { OPENAI_API_KEY: 'present' };
    assert.deepEqual((await usageView(deps)).agents.map((x) => x.id), ['claude-code', 'codex']);
  });

  it('says an agent on an API key has no plan to show', async () => {
    deps.service.cfg.projects[0].agent = { runner: 'codex' } as never;
    const [codex] = (await usageView(deps)).agents;
    assert.deepEqual([codex.id, codex.plan], ['codex', 'api-key']);
  });
});
