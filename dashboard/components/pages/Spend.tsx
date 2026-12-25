'use client';

// The Spend tab of Insights: what agents cost this month, by day, by step, by model and by task.
// The month's total and the cost per task are in the row of numbers above the tabs.

import Link from 'next/link';
import type { SpendView } from '@api/types.ts';
import { modelLabel, sourceLabel, spendText } from '../../lib/format';
import { monthName } from '../../lib/insights';
import { State } from '../State';

type Total = SpendView['summary']['total'];
/** A block of an Insights tab: a sunk card with a hairline ring. */
export const BLOCK = 'overflow-hidden rounded-xl bg-sunk ring-1 ring-inset ring-line';
export const BLOCK_HEAD = 'flex flex-wrap items-baseline justify-between gap-3 px-4 pt-3.5 pb-2';
export const BLOCK_TITLE = 'text-[13px] font-semibold text-ink';
const PANEL = BLOCK;
const HEAD = BLOCK_HEAD;

const dayName = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** A labelled bar, scaled against the largest in its list. */
function Bar({ total, max }: { total: Total; max: number }) {
  const pct = max ? Math.max(total.usd > 0 ? 3 : 0, (total.usd / max) * 100) : 0;
  return (
    <>
      <span className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true">
        <span className="block h-full rounded-full bg-agent" style={{ width: `${pct}%` }} />
      </span>
      <span className={`text-right mono text-[13px] ${total.unknownCalls ? 'text-you' : ''}`}>{spendText(total)}</span>
    </>
  );
}

export function Spend({ project, data, error }: { project: string; data: SpendView | null | undefined; error: string | null | undefined }) {
  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Loading spend…" layout="cards" />;

  const s = data.summary;
  const month = monthName(s.month);
  const tasks = s.byTask.filter((t) => t.project === project);
  const sources = Object.entries(s.bySource).sort((a, b) => b[1].usd - a[1].usd);
  const srcMax = Math.max(0, ...sources.map(([, t]) => t.usd));
  const models = Object.entries(s.byModel ?? {}).sort((a, b) => b[1].usd - a[1].usd);
  const modelMax = Math.max(0, ...models.map(([, t]) => t.usd));
  const taskMax = Math.max(0, ...tasks.map((t) => t.total.usd));
  const days = s.days ?? [];
  const dayMax = Math.max(0, ...days.map((d) => d.total.usd));
  const peak = days.reduce<(typeof days)[number] | null>((a, d) => (d.total.usd > (a?.total.usd ?? 0) ? d : a), null);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px] text-dim">What agents cost in {project}. Only agent model calls cost money. Masna shows spend; it does not cap it.</p>

      {s.total.calls === 0 ? (
        <div className={`${PANEL} px-5 py-10 text-center text-[13px]`}>
          <p className="font-medium">No agent spend in {month} yet.</p>
          <p className="mt-1 text-dim">Each plan, build, review and fix run shows here with what it cost.</p>
        </div>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
            <section aria-labelledby="day-h" className={`${PANEL} flex flex-col`}>
              <div className={HEAD}>
                <h2 id="day-h" className={BLOCK_TITLE}>
                  By day
                </h2>
                <span className="text-xs text-dim">{month}</span>
              </div>
              {/* Beside a taller card the chart grows to fill its own, instead of leaving it half empty. */}
              <div className="flex flex-1 flex-col px-4 pt-3 pb-4">
                <ol className="flex h-36 items-end gap-[3px] lg:h-auto lg:min-h-36 lg:flex-1" aria-label={`Spend per day in ${month}`}>
                  {days.map((d) => {
                    const h = dayMax ? (d.total.usd / dayMax) * 100 : 0;
                    return (
                      <li key={d.day} className="group relative flex h-full flex-1 items-end" title={`${dayName(d.day)}: ${d.total.calls ? spendText(d.total) : 'nothing'}`}>
                        <span className="sr-only">
                          {dayName(d.day)}: {d.total.calls ? spendText(d.total) : 'nothing'}
                        </span>
                        <span className={`block w-full rounded-sm ${d.total.calls ? 'bg-agent group-hover:opacity-80' : 'bg-line'}`} style={{ height: d.total.calls ? `${Math.max(h, 4)}%` : '1px' }} />
                      </li>
                    );
                  })}
                </ol>
                <div className="mono mt-2 flex justify-between text-[11px] text-faint">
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
                <h2 id="step-h" className={BLOCK_TITLE}>
                  Where the money goes
                </h2>
                <span className="text-xs text-dim">by step</span>
              </div>
              <ul className="flex flex-col gap-2.5 px-4 pt-1 pb-4">
                {sources.map(([k, t]) => (
                  <li key={k} className="grid grid-cols-[6.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 text-[13px]">
                    <span className="truncate">{sourceLabel(k)}</span>
                    <Bar total={t} max={srcMax} />
                  </li>
                ))}
              </ul>
              {models.length > 0 && (
                <>
                  <h3 id="model-h" className={`border-t border-line px-4 pt-3.5 pb-1 ${BLOCK_TITLE}`}>
                    By model
                  </h3>
                  <ul aria-labelledby="model-h" className="flex flex-col gap-2.5 px-4 pt-2 pb-4">
                    {models.map(([k, t]) => (
                      <li key={k} className="grid grid-cols-[6.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 text-[13px]">
                        <span className={`truncate ${k === 'unknown' ? 'text-dim' : ''}`} title={k === 'unknown' ? 'Runs from before Masna recorded models' : k}>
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
              <h2 id="task-h" className={BLOCK_TITLE}>
                By task
              </h2>
              <span className="text-xs text-dim">{month}</span>
            </div>
            {tasks.length === 0 ? (
              <p className="px-4 pt-1 pb-4 text-[13px] text-dim">No task spend this month. Spend outside a task, such as the gate’s risk check, is in the totals above.</p>
            ) : (
              <ul className="divide-y divide-line border-t border-line">
                {tasks.slice(0, 30).map((t) => (
                  <li key={t.taskId} className="grid grid-cols-[3rem_minmax(0,1fr)_4.5rem] items-center gap-3 px-4 py-2.5 text-[13px] md:grid-cols-[3rem_minmax(0,1fr)_minmax(8rem,16rem)_4.5rem]">
                    <span className="mono text-xs text-faint">#{t.taskId}</span>
                    <Link href={`/p/${encodeURIComponent(t.project)}/tasks/${t.taskId}`} className="truncate hover:underline">
                      {t.title}
                    </Link>
                    <span className="hidden md:contents">
                      <Bar total={t.total} max={taskMax} />
                    </span>
                    <span className="text-right mono text-[13px] md:hidden">{spendText(t.total)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      <p className="text-xs text-faint">Dollars come from the agent runner or the price table in masna.yml. Calls with no known price show their tokens instead.</p>
    </div>
  );
}
