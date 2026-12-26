'use client';

// The money parts of Insights: where it goes by step and by model, and what each task cost.

import Link from 'next/link';
import type { InsightsView } from '@api/types.ts';
import { modelLabel, spendText } from '../../lib/format';
import { moneyRows, stepLabel } from '../../lib/insights';

type Spend = InsightsView['spend'];
type Total = Spend['total'];

/** A block of the Insights page: a sunk card with a hairline ring. */
export const BLOCK = 'rounded-xl bg-sunk px-4 py-3.5 ring-1 ring-inset ring-line';
export const BLOCK_HEAD = 'mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1';
export const BLOCK_TITLE = 'text-[13px] font-[550] text-ink';
export const FINE = 'text-xs text-dim';

/** One line of a bar list: a name, a bar scaled against the largest, and the amount. */
function MoneyRow({ label, title, total, pct, dim }: { label: string; title?: string; total: Total; pct: number; dim?: boolean }) {
  return (
    <li className="grid grid-cols-[92px_minmax(0,1fr)_auto] items-center gap-2.5 py-1 text-[13px]">
      <span className={`truncate ${dim ? 'text-dim' : ''}`} title={title}>
        {label}
      </span>
      <span className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
        <span className="block h-full rounded-full bg-agent" style={{ width: `${pct}%` }} />
      </span>
      <b className={`min-w-12 text-right font-medium tabular-nums ${total.unknownCalls ? 'text-you' : ''}`}>{spendText(total)}</b>
    </li>
  );
}

export function MoneyByStep({ spend }: { spend: Spend }) {
  const rows = moneyRows(Object.entries(spend.bySource).map(([key, total]) => ({ key, total })));
  return (
    <section aria-labelledby="step-h" className={BLOCK}>
      <div className={BLOCK_HEAD}>
        <h2 id="step-h" className={BLOCK_TITLE}>
          Where the money goes
        </h2>
        <span className={FINE}>by step</span>
      </div>
      {rows.length === 0 ? (
        <p className="py-1 text-[13px] text-dim">No agent has run in this period.</p>
      ) : (
        <ul>
          {rows.map((r) => (
            <MoneyRow key={r.key} label={stepLabel(r.key)} total={r.total} pct={r.pct} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function MoneyByModel({ spend }: { spend: Spend }) {
  const rows = moneyRows(Object.entries(spend.byModel).map(([key, total]) => ({ key, total })));
  if (!rows.length) return null;
  return (
    <section aria-labelledby="model-h" className={BLOCK}>
      <div className={BLOCK_HEAD}>
        <h2 id="model-h" className={BLOCK_TITLE}>
          Which models
        </h2>
        <span className={FINE}>by model</span>
      </div>
      <ul>
        {rows.map((r) => (
          <MoneyRow
            key={r.key}
            label={r.key === 'unknown' ? 'Not recorded' : modelLabel(r.key)}
            title={r.key === 'unknown' ? 'Runs from before Masna recorded which model ran' : modelLabel(r.key)}
            dim={r.key === 'unknown'}
            total={r.total}
            pct={r.pct}
          />
        ))}
      </ul>
    </section>
  );
}

const TASK_ROWS = 30;

/** What each task cost in the period, most expensive first. `showProject` names the project when several are shown. */
export function CostByTask({ spend, when, showProject }: { spend: Spend; when: string; showProject: boolean }) {
  const rows = moneyRows(spend.byTask);
  if (!rows.length) return null;
  return (
    <section aria-labelledby="task-h" className={BLOCK}>
      <div className={BLOCK_HEAD}>
        <h2 id="task-h" className={BLOCK_TITLE}>
          Cost by task
        </h2>
        <span className={FINE}>
          {rows.length > TASK_ROWS ? `the ${TASK_ROWS} that cost most ` : ''}
          {when}
        </span>
      </div>
      <ul>
        {rows.slice(0, TASK_ROWS).map((t) => (
          <li key={`${t.project}-${t.taskId}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-t border-line px-2.5 py-[9px] text-[13.5px] md:grid-cols-[minmax(0,1fr)_minmax(8rem,14rem)_4.5rem]">
            <Link href={`/p/${encodeURIComponent(t.project)}/tasks/${t.taskId}`} className="truncate hover:underline max-md:-my-2.5 max-md:py-2.5">
              {t.title}
              <span className="ml-2 text-xs text-dim tabular-nums">
                {showProject ? `${t.project} ` : ''}#{t.taskId}
              </span>
            </Link>
            <span className="h-1.5 overflow-hidden rounded-full bg-line max-md:hidden" aria-hidden>
              <span className="block h-full rounded-full bg-agent" style={{ width: `${t.pct}%` }} />
            </span>
            <span className={`text-right text-[13px] font-medium tabular-nums ${t.total.unknownCalls ? 'text-you' : ''}`}>{spendText(t.total)}</span>
          </li>
        ))}
      </ul>
      <p className={`${FINE} max-w-[80ch] pt-2`}>Dollars come from the agent runner or the price table in masna.yml. A run with no known price shows its tokens instead. Masna shows what agents cost; it does not cap it.</p>
    </section>
  );
}
