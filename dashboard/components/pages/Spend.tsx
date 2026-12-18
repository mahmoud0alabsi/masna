'use client';

import Link from 'next/link';
import type { SpendView } from '@api/types.ts';
import { modelLabel, sourceLabel, spendText } from '../../lib/format';
import { State } from '../State';
import { useApi } from '../useApi';
import { useRoute } from '../useRoute';

type Total = SpendView['summary']['total'];
const PANEL = 'overflow-hidden rounded-xl border border-line bg-panel';
const HEAD = 'flex items-baseline justify-between gap-3 border-b border-line px-5 py-3';

const monthName = (m: string, style: 'long' | 'short' = 'long') => new Date(`${m}-01T00:00:00Z`).toLocaleString('en-GB', { month: style, timeZone: 'UTC' });
const dayName = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

function Stat({ label, value, sub, dim }: { label: string; value: string; sub: string; dim?: boolean }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-line bg-panel px-5 py-4">
      <span className="text-sm text-dim">{label}</span>
      <span className={`text-3xl font-semibold tracking-tight ${dim ? 'text-dim' : ''}`}>{value}</span>
      <span className="text-sm text-dim">{sub}</span>
    </div>
  );
}

/** A labelled bar, scaled against the largest in its list. */
function Bar({ total, max }: { total: Total; max: number }) {
  const pct = max ? Math.max(total.usd > 0 ? 3 : 0, (total.usd / max) * 100) : 0;
  return (
    <>
      <span className="h-2 overflow-hidden rounded-full bg-raise" aria-hidden="true">
        <span className="block h-full rounded-full bg-st-working" style={{ width: `${pct}%` }} />
      </span>
      <span className={`text-right mono text-sm ${total.unknownCalls ? 'text-st-needs' : ''}`}>{spendText(total)}</span>
    </>
  );
}

export function Spend() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const enc = project ? encodeURIComponent(project) : '';
  const { data, error } = useApi<SpendView>(project ? `/api/projects/${enc}/spend` : null, { project: project ?? undefined, runs: true });

  if (!route) return <State kind="loading" layout="cards" />;
  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Loading spend…" layout="cards" />;

  const s = data.summary;
  const month = monthName(s.month);
  const tasks = s.byTask.filter((t) => t.project === project || !project);
  const doneTasks = tasks.length;
  const perTask = doneTasks ? { ...s.total, usd: tasks.reduce((n, t) => n + t.total.usd, 0) / doneTasks, unknownCalls: 0 } : null;
  const sources = Object.entries(s.bySource).sort((a, b) => b[1].usd - a[1].usd);
  const srcMax = Math.max(0, ...sources.map(([, t]) => t.usd));
  const models = Object.entries(s.byModel ?? {}).sort((a, b) => b[1].usd - a[1].usd);
  const modelMax = Math.max(0, ...models.map(([, t]) => t.usd));
  const taskMax = Math.max(0, ...tasks.map((t) => t.total.usd));
  const days = s.days ?? [];
  const dayMax = Math.max(0, ...days.map((d) => d.total.usd));
  const peak = days.reduce<(typeof days)[number] | null>((a, d) => (d.total.usd > (a?.total.usd ?? 0) ? d : a), null);
  const prev = s.months.length > 1 ? s.months[s.months.length - 2] : null;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Spend</h1>
        <p className="mt-1 text-dim">What agents cost in {project}. Only agent model calls cost money. The factory shows spend; it does not cap it.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label={`This month (${month})`} value={s.total.calls ? spendText(s.total) : '$0'} sub={`${s.total.calls} agent call${s.total.calls === 1 ? '' : 's'}`} />
        <Stat
          label="Per task"
          value={perTask ? spendText(perTask) : 'None yet'}
          dim={!perTask}
          sub={doneTasks ? `average over ${doneTasks} task${doneTasks === 1 ? '' : 's'}` : 'no task spend this month'}
        />
        <Stat
          label={prev ? `${monthName(prev.month)}` : 'Last month'}
          value={prev?.total.calls ? spendText(prev.total) : '$0'}
          dim={!prev?.total.calls}
          sub={prev?.total.calls ? `${prev.total.calls} agent calls` : 'nothing recorded'}
        />
      </div>

      {s.total.calls === 0 ? (
        <div className={`${PANEL} px-5 py-10 text-center`}>
          <p className="font-medium">No agent spend in {month} yet.</p>
          <p className="mt-1 text-sm text-dim">Each plan, build, review and fix run shows here with what it cost.</p>
        </div>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
            <section aria-labelledby="day-h" className={PANEL}>
              <div className={HEAD}>
                <h2 id="day-h" className="font-semibold">
                  By day
                </h2>
                <span className="text-sm text-dim">{month}</span>
              </div>
              <div className="px-5 pb-4 pt-5">
                <ol className="flex h-36 items-end gap-[3px]" aria-label={`Spend per day in ${month}`}>
                  {days.map((d) => {
                    const h = dayMax ? (d.total.usd / dayMax) * 100 : 0;
                    return (
                      <li key={d.day} className="group relative flex h-full flex-1 items-end" title={`${dayName(d.day)}: ${d.total.calls ? spendText(d.total) : 'nothing'}`}>
                        <span className="sr-only">
                          {dayName(d.day)}: {d.total.calls ? spendText(d.total) : 'nothing'}
                        </span>
                        <span className={`block w-full rounded-sm ${d.total.calls ? 'bg-st-working group-hover:opacity-80' : 'bg-raise'}`} style={{ height: d.total.calls ? `${Math.max(h, 4)}%` : '3px' }} />
                      </li>
                    );
                  })}
                </ol>
                <div className="mt-2 flex justify-between text-xs text-dim">
                  <span>{days[0] ? dayName(days[0].day) : ''}</span>
                  {peak && (
                    <span>
                      Busiest: {dayName(peak.day)}, {spendText(peak.total)}
                    </span>
                  )}
                  <span>{days.length ? dayName(days[days.length - 1].day) : ''}</span>
                </div>
              </div>
            </section>

            <section aria-labelledby="step-h" className={PANEL}>
              <div className={HEAD}>
                <h2 id="step-h" className="font-semibold">
                  By workflow step
                </h2>
              </div>
              <ul className="flex flex-col gap-3 px-5 py-4">
                {sources.map(([k, t]) => (
                  <li key={k} className="grid grid-cols-[6.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 text-sm">
                    <span className="truncate">{sourceLabel(k)}</span>
                    <Bar total={t} max={srcMax} />
                  </li>
                ))}
              </ul>
              {models.length > 0 && (
                <>
                  <h3 id="model-h" className="border-t border-line px-5 pb-1 pt-4 text-sm font-semibold">
                    By model
                  </h3>
                  <ul aria-labelledby="model-h" className="flex flex-col gap-3 px-5 pb-4 pt-2">
                    {models.map(([k, t]) => (
                      <li key={k} className="grid grid-cols-[6.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 text-sm">
                        <span className={`truncate ${k === 'unknown' ? 'text-dim' : ''}`} title={k === 'unknown' ? 'Runs from before the factory recorded models' : k}>
                          {modelLabel(k)}
                        </span>
                        <Bar total={t} max={modelMax} />
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </div>

          <section aria-labelledby="task-h" className={PANEL}>
            <div className={HEAD}>
              <h2 id="task-h" className="font-semibold">
                By task
              </h2>
              <span className="text-sm text-dim">{month}</span>
            </div>
            {tasks.length === 0 ? (
              <p className="px-5 py-4 text-sm text-dim">No task spend this month. Spend outside a task, such as the gate’s risk check, is in the totals above.</p>
            ) : (
              <ul className="divide-y divide-line">
                {tasks.slice(0, 30).map((t) => (
                  <li key={t.taskId} className="grid grid-cols-[3rem_minmax(0,1fr)_4.5rem] items-center gap-3 px-5 py-3 text-sm md:grid-cols-[3rem_minmax(0,1fr)_minmax(8rem,16rem)_4.5rem]">
                    <span className="mono text-dim">#{t.taskId}</span>
                    <Link href={`/p/${encodeURIComponent(t.project)}/tasks/${t.taskId}`} className="truncate hover:underline">
                      {t.title}
                    </Link>
                    <span className="hidden md:contents">
                      <Bar total={t.total} max={taskMax} />
                    </span>
                    <span className="text-right mono text-sm md:hidden">{spendText(t.total)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      <p className="text-xs text-dim">Dollars come from the agent runner or the price table in masna.yml. Calls with no known price show their tokens instead.</p>
    </div>
  );
}
