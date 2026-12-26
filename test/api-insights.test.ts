import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import type { FactoryConfig } from '../src/config.ts';
import { SpendStore } from '../src/cost/spend.ts';
import { SqliteDb } from '../src/db.ts';
import { EnforceState } from '../src/enforce/state.ts';
import { Ledger, type LedgerEvent } from '../src/ledger.ts';
import { FactoryService } from '../src/service.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { insightsView, median, periodStart, reviewWaits } from '../src/api/insights.ts';
import { eventText, ledgerView, type ApiDeps } from '../src/api/views.ts';
import { pr as prFacts, file, project } from './helpers.ts';

const MIN = 60_000;
const T0 = Date.parse('2026-12-20T10:00:00Z');
let seq = 0;
const ev = (min: number, type: string, payload: Record<string, unknown>, proj = 'web'): LedgerEvent => ({ seq: ++seq, ts: new Date(T0 + min * MIN).toISOString(), project: proj, type, payload, hash: '' });
const ME = 'me@x.com';

describe('review time', () => {
  it('measures a plan from sent for approval to the answer', () => {
    const w = reviewWaits([ev(0, 'task.planned', { task: 1 }), ev(17, 'task.approved', { task: 1, by: ME, via: 'dashboard' })]);
    assert.deepEqual(w.map((x) => [x.kind, x.ms]), [['plan', 17 * MIN]]);
  });

  it('counts asking for changes as an answer, and the next plan as a new question', () => {
    const w = reviewWaits([
      ev(0, 'task.planned', { task: 1 }),
      ev(5, 'task.revise_requested', { task: 1, by: ME }),
      ev(9, 'task.planned', { task: 1 }),
      ev(12, 'task.approved', { task: 1, by: ME, via: 'linear' }),
    ]);
    assert.deepEqual(w.map((x) => x.ms), [5 * MIN, 3 * MIN]);
  });

  it('leaves out a plan the workflow approved by itself, a stale plan and a cancelled task', () => {
    const w = reviewWaits([
      ev(0, 'task.planned', { task: 1 }),
      ev(1, 'task.approved', { task: 1, via: 'workflow' }),
      ev(0, 'task.planned', { task: 2 }),
      ev(30, 'task.plan_stale', { task: 2 }),
      ev(31, 'task.approved', { task: 2, by: ME }),
      ev(0, 'task.planned', { task: 3 }),
      ev(40, 'task.cancelled', { task: 3, by: ME }),
    ]);
    assert.deepEqual(w, []);
  });

  it('measures a pull request from the gate saying it is ready to the approval in Masna', () => {
    const w = reviewWaits([
      ev(0, 'gate.decision', { pr: 28, verdict: 'pending' }),
      ev(2, 'gate.decision', { pr: 28, verdict: 'would_auto_merge' }),
      ev(3, 'gate.decision', { pr: 28, verdict: 'needs_human' }),
      ev(17, 'enforce.approved', { pr: 28, by: ME }),
      ev(18, 'enforce.merged', { pr: 28, approved_by: ME }),
    ]);
    // From the first time it was ready (minute 2), not from when it was opened or judged again.
    assert.deepEqual(w.map((x) => [x.kind, x.ms]), [['pr', 15 * MIN]]);
  });

  it('starts again when a new commit sends the pull request back to CI', () => {
    const w = reviewWaits([
      ev(0, 'gate.decision', { pr: 5, verdict: 'needs_human' }),
      ev(60, 'gate.decision', { pr: 5, verdict: 'pending' }),
      ev(70, 'gate.decision', { pr: 5, verdict: 'needs_human' }),
      ev(74, 'enforce.approved', { pr: 5, by: ME }),
    ]);
    assert.deepEqual(w.map((x) => x.ms), [4 * MIN]);
  });

  it('does not count a pull request Masna merged alone, or one merged on GitHub', () => {
    const w = reviewWaits([
      ev(0, 'gate.decision', { pr: 1, verdict: 'would_auto_merge' }),
      ev(1, 'enforce.merged', { pr: 1, auto: true }),
      ev(0, 'gate.decision', { pr: 2, verdict: 'needs_human' }),
      ev(50, 'pr.outcome', { prNumber: 2, state: 'merged' }),
      ev(51, 'enforce.approved', { pr: 2, by: ME }),
    ]);
    assert.deepEqual(w, []);
  });

  it('keeps projects apart and counts tests held for approval', () => {
    const w = reviewWaits([
      ev(0, 'gate.decision', { pr: 1, verdict: 'needs_human' }, 'a'),
      ev(4, 'enforce.approved', { pr: 1, by: ME }, 'b'),
      ev(0, 'task.tests_waiting', { task: 9 }, 'a'),
      ev(6, 'task.tests_approved', { task: 9, by: ME }, 'a'),
    ]);
    assert.deepEqual(w.map((x) => [x.kind, x.ms]), [['tests', 6 * MIN]]);
  });

  it('takes the middle wait, or the mean of the two in the middle', () => {
    assert.equal(median([]), null);
    assert.equal(median([9, 1, 5]), 5);
    assert.equal(median([1, 3, 100, 5]), 4);
  });
});

describe('insights view', () => {
  let ledger: Ledger;
  let deps: ApiDeps;
  let state: EnforceState;
  const NOW = Date.now();
  const at = (minAgo: number) => new Date(NOW - minAgo * MIN).toISOString();
  const DAY = 24 * 60;

  const decide = async (proj: string, n: number, verdict: string, head = `h${n}`) => {
    await ledger.recordDecision({
      project: proj, prNumber: n, headSha: head, baseSha: 'b', policyHash: 'p', policySource: 's', mode: 'observe',
      deterministicTier: 'low', finalTier: 'low', verdict: verdict as any, reasons: [], tripwires: [], llm: null,
      facts: prFacts([file('a.ts')], { number: n, title: `PR ${n}` }),
    } as any);
  };
  const merged = (proj: string, n: number, minAgo: number) => ledger.recordOutcome({ project: proj, prNumber: n, state: 'merged', mergedAt: at(minAgo), approvals: 0, changesRequested: 0, reverted: false });

  beforeEach(async () => {
    ledger = await Ledger.open(new SqliteDb(':memory:'));
    const store = new TaskStore(ledger);
    const cfg: FactoryConfig = { home: fs.mkdtempSync(path.join(os.tmpdir(), 'insights-')), deployment: 'individual', projects: [project('web', { pipeline: true }), project('api')] };
    state = new EnforceState(ledger, {});
    const service = new FactoryService(cfg, ledger, { log: () => {}, tasks: { store, pipeline: { approversFor: async () => null, testView: async () => null, asksFor: async () => ({ fix: null, dismiss: null, hint: 'Only a stuck task takes a hint.', moreRounds: null }) } as any, trackerFor: () => null } });
    deps = { service, spend: new SpendStore(ledger.db), now: () => NOW };
  });

  it('counts judged, merged and merged alone in the period, per project or for all', async () => {
    await decide('web', 1, 'pending');
    await decide('web', 1, 'needs_human', 'h1b');
    await decide('web', 2, 'would_auto_merge');
    await decide('api', 1, 'needs_human');
    await merged('web', 1, 60);
    await merged('web', 2, 30);
    await merged('api', 1, 10);
    await state.markAuto('web', 2, 'merged' as any);

    // The decisions were written after this suite's fixed clock, so read with a later one.
    deps = { ...deps, now: () => Date.now() + 1000 };
    const web = await insightsView(deps, 'web', 'week');
    assert.deepEqual([web.project, web.period, web.judged, web.merged, web.mergedAlone], ['web', 'week', 2, 2, 1]);
    assert.equal(Date.parse(web.to) - Date.parse(web.from), 7 * DAY * MIN);
    const all = await insightsView(deps, undefined, 'week');
    assert.deepEqual([all.project, all.judged, all.merged, all.mergedAlone], [null, 3, 3, 1]);
    assert.equal(all.daily.length, 14);
    assert.equal(all.daily.reduce((n: number, d) => n + (d ?? 0), 0), 3);
  });

  it('leaves out what merged before the period, but still draws it in the last 14 days', async () => {
    await decide('web', 1, 'needs_human');
    await merged('web', 1, 8 * DAY);
    const v = await insightsView(deps, 'web', 'week');
    assert.equal(v.merged, 0);
    assert.equal(v.daily.reduce((n: number, d) => n + (d ?? 0), 0), 1);
  });

  it('draws nothing before the first judged pull request', async () => {
    assert.ok((await insightsView(deps, 'web', 'month')).daily.every((d) => d === null));
    await decide('web', 1, 'pending');
    const v = await insightsView(deps, 'web', 'month');
    assert.equal(v.daily.at(-1), 0);
    assert.equal(v.daily[0], null);
  });

  it('adds up spend in the period by step, by model and by task', async () => {
    await deps.spend.record({ project: 'web', source: 'build', runner: 'claude', model: 'm1', costUsd: 0.1, taskId: 1, at: at(60) } as any);
    await deps.spend.record({ project: 'web', source: 'review', runner: 'claude', model: 'm2', costUsd: 0.05, taskId: 1, at: at(30) } as any);
    await deps.spend.record({ project: 'api', source: 'build', runner: 'claude', costUsd: 1, at: at(20) } as any);
    await deps.spend.record({ project: 'web', source: 'build', runner: 'claude', costUsd: 9, at: at(8 * DAY) } as any);
    const v = await insightsView(deps, 'web', 'week');
    assert.equal(v.spend.total.calls, 2);
    assert.ok(Math.abs(v.spend.total.usd - 0.15) < 1e-9);
    assert.deepEqual(Object.keys(v.spend.bySource).sort(), ['build', 'review']);
    assert.deepEqual(Object.keys(v.spend.byModel).sort(), ['m1', 'm2']);
    assert.deepEqual(v.spend.byTask.map((t) => [t.taskId, t.project]), [[1, 'web']]);
    assert.equal((await insightsView(deps, undefined, 'week')).spend.total.calls, 3);
  });

  it('gives the median wait for answers given in the period, and none when nothing was answered', async () => {
    assert.deepEqual((await insightsView(deps, 'web', 'week')).reviewTime, { medianMs: null, waits: 0, plans: 0, tests: 0, prs: 0 });
    await ledger.recordEvent('web', 'task.planned', { task: 1 });
    await ledger.recordEvent('web', 'task.approved', { task: 1, by: ME, via: 'dashboard' });
    await ledger.recordEvent('web', 'gate.decision', { pr: 3, verdict: 'needs_human' });
    await ledger.recordEvent('web', 'enforce.approved', { pr: 3, by: ME });
    await ledger.recordEvent('api', 'task.planned', { task: 2 });
    await ledger.recordEvent('api', 'task.approved', { task: 2, by: ME, via: 'dashboard' });
    // The test's own clock is behind the events it just wrote, so read with a later one.
    const later = { ...deps, now: () => Date.now() + 1000 };
    const v = await insightsView(later, 'web', 'week');
    assert.deepEqual([v.reviewTime.waits, v.reviewTime.plans, v.reviewTime.prs, v.reviewTime.tests], [2, 1, 1, 0]);
    assert.ok(v.reviewTime.medianMs !== null && v.reviewTime.medianMs >= 0 && v.reviewTime.medianMs < 5000);
    assert.equal((await insightsView(later, undefined, 'month')).reviewTime.waits, 3);
  });

  it('starts the month on its first UTC day', () => {
    const now = Date.parse('2026-12-26T10:00:00Z');
    assert.equal(new Date(periodStart('month', now)).toISOString(), '2026-12-01T00:00:00.000Z');
    assert.equal(new Date(periodStart('week', now)).toISOString(), '2026-12-19T10:00:00.000Z');
  });

  it('the ledger answers with more events when asked, up to a ceiling', async () => {
    for (let i = 0; i < 130; i++) await ledger.recordEvent('web', 'task.planning', { task: i });
    assert.equal((await ledgerView(deps, 'web')).events.length, 100);
    assert.equal((await ledgerView(deps, 'web', { limit: 120 })).events.length, 120);
    assert.equal((await ledgerView(deps, 'web', { limit: 99999 })).events.length, 130);
  });
});

describe('event sentences', () => {
  /** Every event type named in the engine's source. */
  const types = (): string[] => {
    const found = new Set<string>();
    const walk = (dir: string) => {
      for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, f.name);
        if (f.isDirectory()) walk(full);
        else if (f.name.endsWith('.ts')) for (const m of fs.readFileSync(full, 'utf8').matchAll(/'((?:task|enforce|revert|config|branch|github_app|gate|pr|report)\.[a-z_]+)'/g)) found.add(m[1]);
      }
    };
    walk(path.join(import.meta.dirname, '..', 'src'));
    found.delete('report.json');
    return [...found];
  };

  it('never shows an internal event name, and says Masna', () => {
    const all = types();
    assert.ok(all.length > 60, `found only ${all.length} event types`);
    for (const type of [...all, 'task.brand_new', 'odd.thing_here', 'revert.some_status']) {
      const text = eventText({ seq: 1, ts: '', project: 'web', type, payload: { pr: 4, task: 2, tier: 'low', by: 'ann', verdict: 'needs_human', final_tier: 'low' }, hash: '' } as any);
      assert.ok(!/\b[a-z]+[._][a-z_]+\b/.test(text), `${type}: ${text}`);
      assert.ok(!text.includes(type.replaceAll(/[._]/g, ' ')) || !type.includes('_'), `${type}: ${text}`);
      assert.ok(!/factory/i.test(text), `${type}: ${text}`);
    }
    const t = (type: string, payload: Record<string, unknown> = {}) => eventText({ seq: 1, ts: '', project: 'web', type, payload, hash: '' } as any);
    assert.equal(t('task.local_ci', { jobs: [{ name: 'check', ok: true }] }), 'Ran your CI on this computer: it passed');
    assert.equal(t('task.debated', { agreed: 12, downgraded: 7 }), 'The challenger went through the review: 12 agreed, 7 downgraded');
    assert.equal(t('task.brand_new'), 'Task updated');
    assert.equal(t('task.fix_requested', { pr: 31, by: 'ann', findings: [{}, {}] }), 'Fix asked for 2 findings on PR #31 by ann');
    assert.equal(t('task.sent_back', { pr: 31, by: 'ann', note: 'Use tabs.' }), 'PR #31 sent back with a note by ann');
    assert.equal(t('task.hint', { by: 'ann' }), 'Hint given to the agents by ann');
    assert.equal(t('task.finding_dismissed', { by: 'ann' }), 'Finding set aside as not a problem by ann');
    assert.equal(t('task.finding_restored', { by: 'ann' }), 'Finding brought back by ann');
    assert.equal(t('task.retried', { by: 'ann', more: 2 }), '2 more fix rounds allowed by ann');
    assert.equal(t('task.retried', { by: 'ann' }), 'Retried by ann');
  });
});
