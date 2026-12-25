'use client';

// Insights: one page per project. A row of numbers, then Spend, Activity and Ledger as tabs.
// The open tab is kept in the address (?tab=activity), so a reload or a shared link opens it.

import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { SpendView } from '@api/types.ts';
import { insightsKpis, mergeBars, type Kpi } from '../../lib/insights';
import { INSIGHTS_TABS, insightsHref, insightsTab, movedTo, type InsightsTab } from '../../lib/route';
import { useProjects } from '../LiveProvider';
import { State } from '../State';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { useApi } from '../useApi';
import { useRoute } from '../useRoute';
import { Activity } from './Activity';
import { Ledger } from './Ledger';
import { BLOCK, BLOCK_HEAD, BLOCK_TITLE, Spend } from './Spend';

const TAB_LABEL: Record<InsightsTab, string> = { spend: 'Spend', activity: 'Activity', ledger: 'Ledger' };

/** The open tab, read from and written to `?tab=`. Changing tab drops the last tab's filters. */
function useTab(project: string | null): [InsightsTab, (t: InsightsTab) => void] {
  const pathname = usePathname();
  const [tab, setTab] = useState<InsightsTab>('spend');
  useEffect(() => {
    const read = () => setTab(insightsTab(new URLSearchParams(location.search).get('tab')));
    read();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, [pathname]);
  const pick = useCallback(
    (t: InsightsTab) => {
      if (project) history.replaceState(history.state, '', insightsHref(project, t));
      setTab(t);
    },
    [project],
  );
  return [tab, pick];
}

/** The row of numbers: each card is one number and one line saying what it counts. */
function Kpis({ items }: { items: Kpi[] }) {
  if (!items.length) return null;
  return (
    <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {items.map((k) => (
        <div key={k.key} className="flex min-w-0 flex-col rounded-xl bg-sunk px-4 py-[13px] ring-1 ring-inset ring-line">
          <dt className="text-[12.5px] text-dim">{k.label}</dt>
          <dd className="flex min-w-0 flex-col">
            <span className="font-display text-[28px] leading-[1.3] font-medium tracking-[-0.04em] tabular-nums">
              {k.value}
              {k.unit && <span className="font-sans text-sm font-normal tracking-normal text-dim"> {k.unit}</span>}
            </span>
            <span className="text-xs text-dim">{k.sub}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

const dayLabel = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toLocaleString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Merges per day for the last 14 days: the same numbers the project list draws as a sparkline. */
function MergesByDay({ daily }: { daily: (number | null)[] }) {
  // Before Masna judged a pull request here there is nothing to draw.
  if (!daily.some((n) => n !== null)) return null;
  const bars = mergeBars(daily);
  const last = bars.length - 1;
  return (
    <section aria-labelledby="merges-h" className={BLOCK}>
      <div className={BLOCK_HEAD}>
        <h2 id="merges-h" className={BLOCK_TITLE}>
          Pull requests merged by day
        </h2>
        <span className="text-xs text-dim">last {bars.length} days</span>
      </div>
      <div className="px-4 pb-3.5">
        <ol className="flex h-28 items-end gap-1 border-b border-line sm:gap-2" aria-label={`Pull requests merged per day, last ${bars.length} days`}>
          {bars.map((b, i) => (
            <li key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${dayLabel(last - i)}: ${b.n === null ? 'no record' : b.n}`}>
              <span className="sr-only">
                {dayLabel(last - i)}: {b.n === null ? 'no record' : `${b.n} merged`}
              </span>
              {b.n ? (
                <span aria-hidden className="mono text-[11px] leading-none text-dim">
                  {b.n}
                </span>
              ) : null}
              <span aria-hidden className={`block w-full max-w-7 rounded-t-[3px] ${b.pct === 100 ? 'bg-masna' : 'bg-masna/45'}`} style={{ height: `${b.pct * 0.8}%` }} />
            </li>
          ))}
        </ol>
        <div className="mono mt-1.5 flex justify-between text-[11px] text-faint">
          <span>{dayLabel(last)}</span>
          <span>{dayLabel(0)}</span>
        </div>
      </div>
    </section>
  );
}

export function Insights() {
  const route = useRoute();
  const project = route?.kind === 'insights' ? route.project : null;
  const [tab, setTab] = useTab(project);
  const projects = useProjects();
  const summary = projects?.find((p) => p.id === project) ?? null;
  const spend = useApi<SpendView>(project ? `/api/projects/${encodeURIComponent(project)}/spend` : null, { project: project ?? undefined, runs: true });

  if (!project) return <State kind="loading" layout="cards" />;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <h1 className="sr-only">Insights for {project}</h1>
      <Kpis items={insightsKpis(project, summary?.week ?? null, spend.data?.summary ?? null)} />
      <Tabs value={tab} onValueChange={(v) => setTab(insightsTab(v))}>
        <TabsList aria-label="Insights">
          {INSIGHTS_TABS.map((t) => (
            <TabsTrigger key={t} value={t}>
              {TAB_LABEL[t]}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="spend">
          <Spend project={project} data={spend.data} error={spend.error} />
        </TabsContent>
        <TabsContent value="activity" className="data-[state=active]:flex data-[state=active]:flex-col data-[state=active]:gap-4">
          {summary && <MergesByDay daily={summary.daily} />}
          <Activity project={project} onLedger={() => setTab('ledger')} />
        </TabsContent>
        <TabsContent value="ledger">
          <Ledger project={project} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** An old address (a project's Spend, Activity or Ledger page, or the Queue page): go to where it lives now. */
export function Moved() {
  const route = useRoute();
  const router = useRouter();
  useEffect(() => {
    if (!route) return;
    const to = movedTo(route, location.search, location.hash);
    if (to) router.replace(to);
  }, [route, router]);
  return <State kind="loading" layout="cards" />;
}
