// The numbers and charts of the Insights page. Every number comes from the engine's count for the
// chosen period and project; a number with nothing behind it says so in words, never a guess.

import type { InsightsPeriod, InsightsView } from '@api/types.ts';
import { spendText } from './format.ts';

type Total = { usd: number; unknownTokens: number; unknownCalls: number; calls: number };

export interface Kpi {
  key: 'judged' | 'alone' | 'spent' | 'review';
  label: string;
  value: string;
  /** Smaller words after the number, such as "of 13" or "median". */
  unit?: string;
  sub: string;
}

const count = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, w: string) => `${count(n)} ${w}${n === 1 ? '' : 's'}`;

/** "2026-12" as "December". */
export function monthName(month: string, style: 'long' | 'short' = 'long'): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleString('en-GB', { month: style, timeZone: 'UTC' });
}

export function isPeriod(v: string | null | undefined): v is InsightsPeriod {
  return v === 'month' || v === 'week';
}

/** The period switch: the month by its name, then the last 7 days. `now` decides which month. */
export function periodOptions(now: number): { value: InsightsPeriod; label: string }[] {
  return [
    { value: 'month', label: monthName(new Date(now).toISOString().slice(0, 7)) },
    { value: 'week', label: 'Last 7 days' },
  ];
}

/** "in December" or "in the last 7 days", for a number's small print. */
export function periodWords(v: Pick<InsightsView, 'period' | 'from'>): string {
  return v.period === 'week' ? 'in the last 7 days' : `in ${monthName(v.from.slice(0, 7))}`;
}

/** The project filter of Insights for every project: all of them together first, then each one. One project needs no filter. */
export function projectOptions(ids: string[]): { value: string; label: string }[] {
  if (ids.length < 2) return [];
  return [{ value: '', label: ids.length === 2 ? 'Both projects' : `All ${ids.length} projects` }, ...ids.map((id) => ({ value: id, label: id }))];
}

/** A wait in the words a person would use: "42 sec", "17 min", "2 h 5 min", "3 days". */
export function waitText(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} sec`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  return `${Math.round(h / 24)} days`;
}

/** Which risk levels merge without a person, in words. Null when it cannot be said in one phrase. */
export function tiersWords(tiersOn: string[] | null | undefined): string | null {
  if (!tiersOn) return null;
  const on = ['low', 'medium'].filter((t) => tiersOn.includes(t));
  if (!on.length) return 'auto-merge is off';
  return on.length === 1 ? `${on[0]} risk only` : 'low and medium risk';
}

/** Tasks that cost something in the period, and their average cost. Null when there are none. */
export function perTask(spend: InsightsView['spend']): { tasks: number; total: Total } | null {
  const tasks = spend.byTask;
  if (!tasks.length) return null;
  return { tasks: tasks.length, total: { ...spend.total, usd: tasks.reduce((n, t) => n + t.total.usd, 0) / tasks.length, unknownCalls: 0 } };
}

/**
 * The four numbers. `tiersOn` is the open project's switched-on risk levels, or null when the
 * numbers are for several projects (each has its own rules).
 */
export function insightsKpis(v: InsightsView, tiersOn: string[] | null = null): Kpi[] {
  const when = periodWords(v);
  const tiers = tiersWords(tiersOn);
  const per = perTask(v.spend);
  const r = v.reviewTime;
  return [
    { key: 'judged', label: 'Pull requests judged', value: count(v.judged), sub: `${count(v.merged)} merged ${when}` },
    {
      key: 'alone',
      label: 'Merged without you',
      value: count(v.mergedAlone),
      ...(v.merged ? { unit: `of ${count(v.merged)}` } : {}),
      sub: `${v.period === 'week' ? 'last 7 days' : monthName(v.from.slice(0, 7))}, ${tiers ?? 'by each project’s rules'}`,
    },
    {
      key: 'spent',
      label: 'Spent on agents',
      value: v.spend.total.calls ? spendText(v.spend.total) : '$0',
      sub: `${per ? `${spendText(per.total)} a task, ` : ''}${plural(v.spend.total.calls, 'agent run')}`,
    },
    r.medianMs === null
      ? { key: 'review', label: 'Your review time', value: '–', sub: `nothing waited for your answer ${when}` }
      : { key: 'review', label: 'Your review time', value: waitText(r.medianMs), unit: 'median', sub: `from asked to your answer, ${plural(r.waits, 'time')}` },
  ];
}

export interface DayBar {
  n: number | null;
  /** Bar height, 0 to 100. */
  pct: number;
  /** The tallest day, drawn solid. */
  peak: boolean;
  /** "12 Dec" under the first day, the last day and the tallest; empty under the rest. */
  label: string;
  /** The day in full, for the tooltip and screen readers. */
  day: string;
}

/**
 * Merges per day as bars, oldest first, ending on the UTC day of `now`. Days before the gate
 * judged a pull request (null) draw nothing.
 */
export function mergeBars(daily: (number | null)[], now: number): DayBar[] {
  const max = Math.max(0, ...daily.map((n) => n ?? 0));
  const last = daily.length - 1;
  const peakAt = max ? daily.indexOf(max) : -1;
  return daily.map((n, i) => {
    const day = new Date(now - (last - i) * 86_400_000).toLocaleString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    return { n, pct: n && max ? Math.max(4, Math.round((n / max) * 100)) : 0, peak: i === peakAt, label: i === 0 || i === last || i === peakAt ? day : '', day };
  });
}

/** The pipeline step a spend row belongs to, as short as the chart's first column. */
const STEP: Record<string, string> = {
  risk_check: 'Risk check', plan: 'Plan', tests: 'Tests', build: 'Build', review: 'Review', challenge: 'Challenge', fix: 'Fix',
  pr_comments: 'PR comments', ci_fix: 'CI fixes', conflict: 'Conflicts', test: 'Test runs', install: 'Install', ci: 'Local CI', visual: 'Visual check', learn: 'Lessons',
};
export function stepLabel(source: string): string {
  if (STEP[source]) return STEP[source];
  const w = source.replaceAll(/[._-]+/g, ' ').trim();
  return w ? w.charAt(0).toUpperCase() + w.slice(1) : 'Other';
}

/** Rows for a bar list, largest first, each with its share of the largest. Free rows are left out. */
export function moneyRows<T extends { total: Total }>(rows: T[]): (T & { pct: number })[] {
  const paid = rows.filter((r) => r.total.usd > 0 || r.total.unknownCalls > 0).sort((a, b) => b.total.usd - a.total.usd);
  const max = Math.max(0, ...paid.map((r) => r.total.usd));
  return paid.map((r) => ({ ...r, pct: max ? Math.max(r.total.usd > 0 ? 2 : 0, Math.round((r.total.usd / max) * 100)) : 0 }));
}
