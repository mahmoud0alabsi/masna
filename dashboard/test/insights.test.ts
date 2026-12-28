import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { InsightsView } from '@api/types.ts';
import { insightsKpis, mergeBars, moneyRows, monthName, periodOptions, periodWords, perTask, projectOptions, stepLabel, tiersWords, waitText } from '../lib/insights.ts';

const t = (usd: number, calls = 1) => ({ usd, unknownTokens: 0, unknownCalls: 0, calls });
const view = (over: Partial<InsightsView> = {}): InsightsView => ({
  project: 'web',
  period: 'month',
  from: '2026-12-01T00:00:00.000Z',
  to: '2026-12-26T10:00:00.000Z',
  judged: 31,
  merged: 13,
  mergedAlone: 1,
  spend: { total: t(9.58, 102), bySource: {}, byModel: {}, byTask: [{ taskId: 1, num: 1, title: 'a', project: 'web', total: t(1) }, { taskId: 2, num: 2, title: 'b', project: 'web', total: t(2) }] },
  reviewTime: { medianMs: 17 * 60_000, waits: 5, plans: 3, tests: 0, prs: 2 },
  daily: [],
  ...over,
});

describe('insights numbers', () => {
  it('shows four numbers for the period, each with what it counts', () => {
    const k = insightsKpis(view(), ['low']);
    assert.deepEqual(k.map((x) => x.key), ['judged', 'alone', 'spent', 'review']);
    assert.deepEqual(k[0], { key: 'judged', label: 'Pull requests judged', value: '31', sub: '13 merged in December' });
    assert.deepEqual(k[1], { key: 'alone', label: 'Merged without you', value: '1', unit: 'of 13', sub: 'December, low risk only' });
    assert.deepEqual(k[2], { key: 'spent', label: 'Spent on agents', value: '$9.58', sub: '$1.50 a task, 102 agent runs' });
    assert.deepEqual(k[3], { key: 'review', label: 'Your review time', value: '17 min', unit: 'median', sub: 'from asked to your answer, 5 times' });
  });

  it('words the last 7 days and several projects', () => {
    const k = insightsKpis(view({ period: 'week', from: '2026-12-19T10:00:00.000Z', project: null }));
    assert.equal(k[0].sub, '13 merged in the last 7 days');
    assert.equal(k[1].sub, 'last 7 days, by each project’s rules');
  });

  it('says so in words when there is nothing to count, never a made-up number', () => {
    const k = insightsKpis(view({ merged: 0, mergedAlone: 0, judged: 0, spend: { total: t(0, 0), bySource: {}, byModel: {}, byTask: [] }, reviewTime: { medianMs: null, waits: 0, plans: 0, tests: 0, prs: 0 } }), []);
    assert.deepEqual(k[1], { key: 'alone', label: 'Merged without you', value: '0', sub: 'December, auto-merge is off' });
    assert.deepEqual(k[2], { key: 'spent', label: 'Spent on agents', value: '$0', sub: '0 agent runs' });
    assert.deepEqual(k[3], { key: 'review', label: 'Your review time', value: '–', sub: 'nothing waited for your answer in December' });
    assert.equal(perTask(view({ spend: { total: t(0, 0), bySource: {}, byModel: {}, byTask: [] } }).spend), null);
  });

  it('writes a wait the way a person would say it', () => {
    assert.equal(waitText(42_000), '42 sec');
    assert.equal(waitText(17 * 60_000 + 20_000), '17 min');
    assert.equal(waitText(2 * 3600_000), '2 h');
    assert.equal(waitText(125 * 60_000), '2 h 5 min');
    assert.equal(waitText(72 * 3600_000), '3 days');
  });

  it('names the risk levels that merge without a person', () => {
    assert.equal(tiersWords(['low']), 'low risk only');
    assert.equal(tiersWords(['medium', 'low']), 'low and medium risk');
    assert.equal(tiersWords([]), 'auto-merge is off');
    assert.equal(tiersWords(null), null);
  });
});

describe('insights switches', () => {
  it('names the month and the last 7 days', () => {
    assert.deepEqual(periodOptions(Date.parse('2026-12-26T10:00:00Z')), [{ value: 'month', label: 'December' }, { value: 'week', label: 'Last 7 days' }]);
    assert.equal(periodWords({ period: 'month', from: '2026-11-01T00:00:00.000Z' }), 'in November');
    assert.equal(monthName('2026-12', 'short'), 'Dec');
  });

  it('offers every project together only when there is more than one', () => {
    assert.deepEqual(projectOptions(['web']), []);
    assert.deepEqual(projectOptions(['a', 'b']).map((o) => o.label), ['Both projects', 'a', 'b']);
    assert.deepEqual(projectOptions(['a', 'b', 'c'])[0], { value: '', label: 'All 3 projects' });
  });
});

describe('insights charts', () => {
  const NOW = Date.parse('2026-12-25T16:00:00Z');
  it('scales the days to the tallest, labels the ends and the peak', () => {
    const bars = mergeBars([0, 6, 0, 15, 1], NOW);
    assert.deepEqual(bars.map((b) => b.pct), [0, 40, 0, 100, 7]);
    assert.deepEqual(bars.map((b) => b.peak), [false, false, false, true, false]);
    assert.deepEqual(bars.map((b) => b.label), ['21 Dec', '', '', '24 Dec', '25 Dec']);
    assert.equal(bars[1].day, '22 Dec');
  });

  it('draws nothing for days before the first judged pull request, and for an empty fortnight', () => {
    assert.deepEqual(mergeBars([null, null, 2], NOW).map((b) => [b.n, b.pct]), [[null, 0], [null, 0], [2, 100]]);
    assert.ok(mergeBars([0, 0], NOW).every((b) => b.pct === 0 && !b.peak));
  });

  it('names each step in a word or two, and never shows an internal name', () => {
    assert.equal(stepLabel('review'), 'Review');
    assert.equal(stepLabel('pr_comments'), 'PR comments');
    assert.equal(stepLabel('ci_fix'), 'CI fixes');
    assert.equal(stepLabel('some_new_step'), 'Some new step');
  });

  it('lists what cost money, largest first, without the free rows', () => {
    const rows = moneyRows([{ key: 'fix', total: t(0.35) }, { key: 'tests', total: t(0) }, { key: 'review', total: t(3.49) }]);
    assert.deepEqual(rows.map((r) => [r.key, r.pct]), [['review', 100], ['fix', 10]]);
  });
});
