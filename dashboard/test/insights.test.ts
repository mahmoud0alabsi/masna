import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { insightsKpis, mergeBars, monthName, perTask, type KpiSpend } from '../lib/insights.ts';

const t = (usd: number, calls = 1) => ({ usd, unknownTokens: 0, unknownCalls: 0, calls });
const spend = (over: Partial<KpiSpend> = {}): KpiSpend => ({
  month: '2026-12',
  total: t(9.58, 102),
  months: [{ month: '2026-11', total: t(0, 0) }, { month: '2026-12', total: t(9.58, 102) }],
  byTask: [{ project: 'web', total: t(1) }, { project: 'web', total: t(2) }, { project: 'api', total: t(30) }],
  ...over,
});

describe('insights numbers', () => {
  it('shows the week and the month, each with what it counts', () => {
    const k = insightsKpis('web', { merged: 7, mergedByFactory: 2 }, spend());
    assert.deepEqual(k.map((x) => x.key), ['merged', 'alone', 'spent', 'perTask']);
    assert.deepEqual(k[0], { key: 'merged', label: 'Pull requests merged', value: '7', sub: 'in the last 7 days' });
    assert.deepEqual(k[1], { key: 'alone', label: 'Merged without you', value: '2', unit: 'of 7', sub: 'by your rules, in the last 7 days' });
    assert.deepEqual(k[2], { key: 'spent', label: 'Spent on agents', value: '$9.58', sub: '102 agent calls in December' });
    assert.deepEqual(k[3], { key: 'perTask', label: 'Cost per task', value: '$1.50', sub: 'average over 2 tasks in December' });
  });

  it('names last month only when something was spent then', () => {
    const k = insightsKpis('web', null, spend({ months: [{ month: '2026-11', total: t(4.1, 40) }, { month: '2026-12', total: t(9.58, 102) }] }));
    assert.equal(k[0].sub, '102 agent calls in December, $4.10 in November');
  });

  it('leaves out what has no data instead of guessing', () => {
    assert.deepEqual(insightsKpis('web', null, null), []);
    assert.deepEqual(insightsKpis('web', { merged: 0, mergedByFactory: 0 }, null).map((x) => [x.key, x.value, x.unit]), [['merged', '0', undefined], ['alone', '0', undefined]]);
    const none = insightsKpis('web', null, spend({ total: t(0, 0), byTask: [] }));
    assert.deepEqual(none.map((x) => [x.key, x.value, x.sub]), [['spent', '$0', '0 agent calls in December']]);
  });

  it('never turns calls with no known price into dollars', () => {
    const total = { usd: 1, unknownTokens: 1200, unknownCalls: 1, calls: 3 };
    assert.equal(insightsKpis('web', null, spend({ total, byTask: [] }))[0].value, '$1.00 + 1,200 tokens, price unknown');
  });

  it('averages only this project’s tasks', () => {
    assert.equal(perTask(spend(), 'api')!.total.usd, 30);
    assert.equal(perTask(spend(), null)!.tasks, 3);
    assert.equal(perTask(spend(), 'none'), null);
  });

  it('names a month', () => {
    assert.equal(monthName('2026-12'), 'December');
    assert.equal(monthName('2026-01', 'short'), 'Jan');
  });

  it('scales merge bars to the busiest day and draws nothing for days with no record', () => {
    assert.deepEqual(mergeBars([null, 0, 15, 1]), [{ n: null, pct: 0 }, { n: 0, pct: 0 }, { n: 15, pct: 100 }, { n: 1, pct: 7 }]);
    assert.deepEqual(mergeBars([1, 30])[0], { n: 1, pct: 6 });
    assert.deepEqual(mergeBars([0, 0]), [{ n: 0, pct: 0 }, { n: 0, pct: 0 }]);
    assert.deepEqual(mergeBars([]), []);
  });
});
