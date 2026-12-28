'use client';

// Insights: what got merged, what it cost, and how much of it needed you. The same page twice:
// at /insights for every project (with a filter to pick one out), and at a project's own address
// for that project only. On it: the period switch, four numbers, pull requests by day beside
// where the money goes, then History. The switch and the filter are kept in the address, so a
// reload or a shared link opens the same view.

import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import type { InsightsView } from '@api/types.ts';
import { insightsKpis, isPeriod, mergeBars, periodOptions, periodWords, projectOptions, type Kpi } from '../../lib/insights';
import { allInsightsHref, insightsMovedTo, movedTo } from '../../lib/route';
import { useProjects } from '../LiveProvider';
import { UsageView } from '../PlanUsage';
import { Seg } from '../Seg';
import { State } from '../State';
import { Select } from '../ui/select';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';
import { useRoute } from '../useRoute';
import { History } from './Activity';
import { BLOCK, BLOCK_HEAD, BLOCK_TITLE, CostByTask, FINE, MoneyByModel, MoneyByStep } from './Spend';

/** The row of numbers: each card is one number and one line saying what it counts. */
function Kpis({ items }: { items: Kpi[] }) {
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

/** Merges per day for the last 14 days, the tallest day solid. */
function PrsByDay({ daily, now }: { daily: (number | null)[]; now: number }) {
  const bars = mergeBars(daily, now);
  const any = daily.some((n) => n !== null);
  return (
    <section aria-labelledby="prs-day-h" className={BLOCK}>
      <div className={BLOCK_HEAD}>
        <h2 id="prs-day-h" className={BLOCK_TITLE}>
          Pull requests by day
        </h2>
        <span className={FINE}>merged, last {bars.length} days</span>
      </div>
      {!any ? (
        <p className="py-1 text-[13px] text-dim">Masna has not judged a pull request here yet.</p>
      ) : (
        <ol className="grid h-[190px] items-end gap-1 pt-[18px] sm:gap-1.5" style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }} aria-label={`Pull requests merged per day, last ${bars.length} days`}>
          {bars.map((b, i) => (
            <li key={i} className="relative flex h-full flex-col items-center justify-end gap-[3px] pb-5" title={`${b.day}: ${b.n === null ? 'no record' : `${b.n} merged`}`}>
              <span className="sr-only">
                {b.day}: {b.n === null ? 'no record' : `${b.n} merged`}
              </span>
              {b.n ? (
                <b aria-hidden className="text-[11.5px] leading-none font-medium text-dim tabular-nums">
                  {b.n}
                </b>
              ) : null}
              <i aria-hidden className={`block w-full max-w-[26px] rounded-t-[3px] bg-masna ${b.peak ? '' : 'opacity-55'}`} style={{ height: `${b.pct}%` }} />
              <span aria-hidden className={`absolute bottom-0 text-[11px] whitespace-nowrap text-faint ${i === 0 ? 'left-0' : i === bars.length - 1 ? 'right-0' : ''}`}>
                {b.label}
              </span>
              <span aria-hidden className="absolute -inset-x-[3px] bottom-[19px] h-px bg-line-2" />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function Insights() {
  const route = useRoute();
  const router = useRouter();
  const onPage = route?.kind === 'insights';
  // The project's own page shows that project and nothing else; /insights shows every project.
  const own = route?.kind === 'insights' ? (route.project ?? null) : null;
  const projects = useProjects();
  const now = useNow(60_000);
  const [periodQ, setPeriod] = useQueryParam('period', 'month');
  const [pickedQ, setPicked] = useQueryParam('project', '');
  const [viewQ, setView] = useQueryParam('view', 'overview');
  // Plans belong to the account, so only the page for every project has this view.
  const usage = !own && viewQ === 'usage';
  const period = isPeriod(periodQ) ? periodQ : 'month';
  const ids = (projects ?? []).map((p) => p.id).sort();
  const options = projectOptions(ids);
  // On /insights one project can be picked out; a name that is no project means all of them.
  const picked = !own && pickedQ && ids.includes(pickedQ) ? pickedQ : null;
  const shown = own ?? picked;
  // A picked project is only known to be one once the projects are read.
  const waiting = !own && pickedQ !== '' && !projects;
  const q = new URLSearchParams({ period });
  if (shown) q.set('project', shown);
  const { data, error } = useApi<InsightsView>(onPage && !waiting ? `/api/insights?${q}` : null, { project: shown ?? undefined, runs: true });

  // An address from when this page could also show every project goes to the page that does.
  useEffect(() => {
    if (!own) return;
    const to = insightsMovedTo(location.search);
    if (to) router.replace(to);
  }, [own, router]);

  // An old Activity or Ledger address lands on History.
  useEffect(() => {
    const tab = new URLSearchParams(location.search).get('tab');
    if (!data || (tab !== 'activity' && tab !== 'ledger')) return;
    document.getElementById('history')?.scrollIntoView({ block: 'start' });
  }, [data]);

  if (!onPage || waiting) return <State kind="loading" layout="insights" />;

  const summary = shown ? (projects?.find((p) => p.id === shown) ?? null) : null;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <h1 className="sr-only">Insights{shown ? ` for ${shown}` : ', all projects'}</h1>
      <div className="flex flex-wrap items-center gap-2.5">
        {!own && <Seg label="View" value={usage ? 'usage' : 'overview'} options={[{ value: 'overview', label: 'Overview' }, { value: 'usage', label: 'Usage' }]} onChange={setView} />}
        {!usage && <Seg label="Period" value={period} options={periodOptions(now)} onChange={setPeriod} />}
        {own
          ? // With one project there is nothing more to see on the page for all of them.
            options.length > 0 && (
              <Link href={allInsightsHref({ period })} className="sf-tap inline-flex items-center gap-1 text-[13px] text-dim hover:text-ink">
                All projects
                <ArrowRight aria-hidden className="size-3.5" />
              </Link>
            )
          : !usage && options.length > 0 && <Select label="Project" className="min-w-40" value={picked ?? ''} onChange={setPicked} options={options} />}
      </div>
      {usage ? (
        <UsageView />
      ) : error && !data ? (
        <State kind="error" text={error} />
      ) : !data ? (
        <State kind="loading" text="Loading the numbers…" layout="insights" />
      ) : (
        <>
          <Kpis items={insightsKpis(data, shown ? (summary?.tiersOn ?? null) : null)} />
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(260px,1fr)]">
            <PrsByDay daily={data.daily} now={Date.parse(data.to)} />
            <div className="flex min-w-0 flex-col gap-4">
              <MoneyByStep spend={data.spend} />
              <MoneyByModel spend={data.spend} />
            </div>
          </div>
        </>
      )}
      {!usage && <History project={shown} />}
      {!usage && data && <CostByTask spend={data.spend} when={periodWords(data)} showProject={!shown} />}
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
  return <State kind="loading" layout="insights" />;
}
