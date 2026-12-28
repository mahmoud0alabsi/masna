// `masna cost [project] [--month YYYY-MM]`: model spend per project and month. Show only.
import { currentMonth, SOURCE_LABEL, spendText, type SpendSummary, type SpendTotal } from './cost/spend.ts';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function parseCostCommand(args: string[]): { project?: string; month: string } {
  let month = currentMonth();
  let project: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--month') {
      const m = args[++i] ?? '';
      if (!MONTH_RE.test(m)) throw new Error(`--month must be YYYY-MM, got "${m}"`);
      month = m;
    } else if (args[i]) project = args[i];
  }
  return { ...(project ? { project } : {}), month };
}

const sourceLabel = (s: string) => SOURCE_LABEL[s] ?? s;

export function formatCost(s: SpendSummary): string {
  if (!s.total.calls) return `No model spend recorded in ${s.month}.`;
  const rows = (pairs: [string, SpendTotal][]) => {
    const w = Math.max(...pairs.map(([k]) => k.length));
    return pairs.map(([k, t]) => `  ${k.padEnd(w)}  ${spendText(t)}  (${t.calls} call${t.calls === 1 ? '' : 's'})`);
  };
  const out = [`Spend in ${s.month}: ${spendText(s.total)}`, '', 'By project:'];
  out.push(...rows(Object.entries(s.byProject).sort((a, b) => b[1].usd - a[1].usd)));
  out.push('', 'By kind:');
  out.push(...rows(Object.entries(s.bySource).sort((a, b) => b[1].usd - a[1].usd).map(([k, t]) => [sourceLabel(k), t] as [string, SpendTotal])));
  if (s.byModel && Object.keys(s.byModel).length) {
    out.push('', 'By model:');
    out.push(...rows(Object.entries(s.byModel).sort((a, b) => b[1].usd - a[1].usd).map(([k, t]) => [k === 'unknown' ? 'not recorded' : k, t] as [string, SpendTotal])));
  }
  if (s.byTask.length) {
    out.push('', 'By task:');
    out.push(...rows(s.byTask.slice(0, 20).map((t) => [`${t.project}#${t.num} ${t.title}`, t.total] as [string, SpendTotal])));
  }
  out.push('', `Last 6 months: ${s.months.map((m) => `${m.month} ${spendText(m.total)}`).join(' · ')}`);
  return out.join('\n');
}
