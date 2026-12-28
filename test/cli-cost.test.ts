import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatCost, parseCostCommand } from '../src/cli-cost.ts';
import { currentMonth, type SpendSummary, type SpendTotal } from '../src/cost/spend.ts';

const t = (usd: number, calls = 1, unknownTokens = 0, unknownCalls = 0): SpendTotal => ({ usd, calls, unknownTokens, unknownCalls });

function summary(over: Partial<SpendSummary> = {}): SpendSummary {
  const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'].map((month) => ({ month, total: t(0, 0) }));
  months[5].total = t(5.25, 4, 1500, 1);
  return {
    month: '2026-12',
    total: t(5.25, 4, 1500, 1),
    byProject: { web: t(4, 3, 1500, 1), api: t(1.25, 1) },
    bySource: { build: t(3, 2, 1500, 1), risk_check: t(2.25, 2) },
    byModel: { 'claude-sonnet-5-5': t(5.25, 3), unknown: t(0, 1, 1500, 1) },
    byTask: [{ taskId: 3, num: 3, title: 'Add dark mode', project: 'web', total: t(3, 2, 1500, 1) }],
    days: [],
    months,
    ...over,
  };
}

describe('masna cost', () => {
  it('parses a project and a month', () => {
    assert.deepEqual(parseCostCommand(['web', '--month', '2026-11']), { project: 'web', month: '2026-11' });
    assert.deepEqual(parseCostCommand([]), { month: currentMonth() });
    assert.throws(() => parseCostCommand(['--month', '2026-13']), /YYYY-MM/);
    assert.throws(() => parseCostCommand(['--month', 'december']), /YYYY-MM/);
  });

  it('prints totals per project, per source and per task, with unpriced tokens apart', () => {
    const out = formatCost(summary());
    assert.match(out, /Spend in 2026-12/);
    assert.match(out, /web\s+\$4\.00 \+ 1,500 tokens, price unknown/);
    assert.match(out, /api\s+\$1\.25/);
    assert.match(out, /risk check\s+\$2\.25/);
    assert.match(out, /Add dark mode/);
    assert.match(out, /2026-07 \$0\.00/);
    assert.match(out, /2026-12 \$5\.25/);
    assert.doesNotMatch(out, /undefined|NaN/);
  });

  it('says so when nothing was spent', () => {
    const empty = summary({ total: t(0, 0), byProject: {}, bySource: {}, byTask: [] });
    assert.match(formatCost(empty), /No model spend recorded in 2026-12\./);
  });
});
