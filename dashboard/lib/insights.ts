// The row of numbers at the top of Insights. Every number comes from what the API already
// returns (the project's last 7 days and this month's spend); a card with nothing behind it is
// left out, never filled with a guess.

import { spendText } from './format.ts';

type Total = { usd: number; unknownTokens: number; unknownCalls: number; calls: number };

export interface Kpi {
  key: 'merged' | 'alone' | 'spent' | 'perTask';
  label: string;
  value: string;
  /** Smaller words after the number, such as "of 7". */
  unit?: string;
  sub: string;
}

export interface KpiWeek {
  merged: number;
  mergedByFactory: number;
}

export interface KpiSpend {
  month: string;
  total: Total;
  months: { month: string; total: Total }[];
  byTask: { project: string; total: Total }[];
}

const plural = (n: number, w: string) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;

/** "2026-12" as "December". */
export function monthName(month: string, style: 'long' | 'short' = 'long'): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleString('en-GB', { month: style, timeZone: 'UTC' });
}

/** Tasks that cost something this month in this project, and their average. Null when there are none. */
export function perTask(spend: KpiSpend, project: string | null): { tasks: number; total: Total } | null {
  const tasks = spend.byTask.filter((t) => !project || t.project === project);
  if (!tasks.length) return null;
  return { tasks: tasks.length, total: { ...spend.total, usd: tasks.reduce((n, t) => n + t.total.usd, 0) / tasks.length, unknownCalls: 0 } };
}

export function insightsKpis(project: string | null, week: KpiWeek | null, spend: KpiSpend | null): Kpi[] {
  const out: Kpi[] = [];
  if (week) {
    out.push({ key: 'merged', label: 'Pull requests merged', value: week.merged.toLocaleString('en-US'), sub: 'in the last 7 days' });
    out.push({
      key: 'alone',
      label: 'Merged without you',
      value: week.mergedByFactory.toLocaleString('en-US'),
      ...(week.merged ? { unit: `of ${week.merged.toLocaleString('en-US')}` } : {}),
      sub: 'by your rules, in the last 7 days',
    });
  }
  if (spend) {
    const month = monthName(spend.month);
    const prev = spend.months.length > 1 ? spend.months[spend.months.length - 2] : null;
    const before = prev?.total.calls ? `, ${spendText(prev.total)} in ${monthName(prev.month)}` : '';
    out.push({
      key: 'spent',
      label: 'Spent on agents',
      value: spend.total.calls ? spendText(spend.total) : '$0',
      sub: `${plural(spend.total.calls, 'agent call')} in ${month}${before}`,
    });
    const per = perTask(spend, project);
    // No task cost anything yet: there is no average to show, so the card is left out.
    if (per) out.push({ key: 'perTask', label: 'Cost per task', value: spendText(per.total), sub: `average over ${plural(per.tasks, 'task')} in ${month}` });
  }
  return out;
}

/** Merges per day as bar heights. Days before Masna judged a pull request here (null) draw nothing. */
export function mergeBars(daily: (number | null)[]): { n: number | null; pct: number }[] {
  const max = Math.max(0, ...daily.map((n) => n ?? 0));
  return daily.map((n) => ({ n, pct: n && max ? Math.max(6, Math.round((n / max) * 100)) : 0 }));
}
