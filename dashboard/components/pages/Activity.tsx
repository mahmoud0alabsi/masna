'use client';

// History on the Insights page: the ledger as one list of plain lines, newest first, with the
// tamper check as one line at the top. What were the Activity and Ledger pages are this list.

import Link from 'next/link';
import { useState } from 'react';
import type { LedgerView, TaskRow } from '@api/types.ts';
import { byDay, historyItems, type HistoryItem, type Who } from '../../lib/activity';
import { useSession } from '../LiveProvider';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { SkeletonRows } from '../Skeleton';
import { BLOCK, BLOCK_HEAD, BLOCK_TITLE, FINE } from './Spend';

// Who did it, as a dot beside the name: the colours of the workflow's three lanes.
export const WHO_DOT: Record<Who, string> = { you: 'bg-you', agent: 'bg-agent', masna: 'bg-masna', source: 'bg-faint' };

/** How many lines the list opens with, and the steps "Show more" takes. The engine answers at most 1,000. */
const FIRST = 12;
const STEPS = [100, 300, 1000];

function Row({ item, showProject }: { item: HistoryItem; showProject: boolean }) {
  const time = new Date(item.ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return (
    <li className="grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-baseline gap-x-2.5 gap-y-0.5 border-t border-line px-2.5 py-[9px] text-[13.5px] sm:grid-cols-[3.25rem_7.25rem_minmax(0,1fr)_auto]">
      <time dateTime={item.ts} title={new Date(item.ts).toLocaleString()} className="font-mono text-xs whitespace-nowrap text-dim">
        {time}
      </time>
      <span className="flex min-w-0 items-center gap-[7px] whitespace-nowrap text-dim">
        {/* Good news is green; otherwise the dot is the colour of who did it. */}
        <span aria-hidden className={`size-[7px] shrink-0 rounded-full ${item.good ? 'bg-ok' : WHO_DOT[item.who]}`} />
        <span className="truncate">{item.name}</span>
      </span>
      <p className="min-w-0 break-words max-sm:order-last max-sm:col-span-3 max-sm:pl-[3.875rem]">{item.text}</p>
      {item.ref ? (
        <Link href={item.ref.href} className="sf-tap text-right whitespace-nowrap text-dim tabular-nums hover:text-ink hover:underline">
          {showProject ? `${item.project} ` : ''}
          {item.ref.label}
        </Link>
      ) : (
        <span className="text-right text-dim">{showProject ? item.project : ''}</span>
      )}
    </li>
  );
}

export function History({ project }: { project: string | null }) {
  const { session } = useSession();
  const now = useNow(60_000);
  const [step, setStep] = useState(0);
  const [open, setOpen] = useState(false);
  const q = new URLSearchParams();
  if (project) q.set('project', project);
  if (step > 0) q.set('limit', String(STEPS[step]));
  const { data, error } = useApi<LedgerView>(`/api/ledger${q.size ? `?${q}` : ''}`, { project: project ?? undefined, jobs: true });
  // Which task opened each pull request, so a pull request's line leads to its task.
  const tasks = useApi<TaskRow[]>(project ? `/api/projects/${encodeURIComponent(project)}/tasks` : '/api/tasks', { project: project ?? undefined });

  const head = (right: React.ReactNode) => (
    <div className={BLOCK_HEAD}>
      <h2 id="history-h" tabIndex={-1} className={`${BLOCK_TITLE} outline-none`}>
        History
      </h2>
      {right}
    </div>
  );

  if (!data)
    return (
      <section id="history" aria-labelledby="history-h" className={`${BLOCK} scroll-mt-6`}>
        {head(null)}
        {error ? (
          <p role="alert" className="py-1 text-[13px] text-bad">
            {error}
          </p>
        ) : (
          <div role="status">
            <span className="sr-only">Loading history</span>
            <SkeletonRows rows={6} bare />
          </div>
        )}
      </section>
    );

  const v = data.verify;
  const known = new Map((tasks.data ?? []).filter((t) => t.prNumber !== null).map((t) => [`${t.project}#${t.prNumber}`, t.id]));
  const all = historyItems(data.events, session?.actor ?? null, known, data.taskNums);
  const shown = open ? all : all.slice(0, FIRST);
  const days = byDay(shown, now);
  const limit = STEPS[step];
  // The list holds the newest events the engine sent; there are more when the record is longer.
  const more = data.events.length >= limit && step < STEPS.length - 1;

  return (
    <section id="history" aria-labelledby="history-h" className={`${BLOCK} scroll-mt-6`}>
      {head(
        v.ok ? (
          <span role="status" className={`${FINE} inline-flex items-center gap-1.5`}>
            <span aria-hidden className="size-2 rounded-full bg-ok" />
            Record intact, {v.events.toLocaleString('en-US')} events checked
          </span>
        ) : (
          <span role="alert" className="inline-flex items-center gap-1.5 text-xs font-semibold text-bad">
            <span aria-hidden className="size-2 rounded-full bg-bad" />
            Record broken at event {v.brokenAt ?? '?'}: an event was changed or removed after it was written
          </span>
        ),
      )}
      {all.length === 0 ? (
        <p className="py-1 text-[13px] text-dim">{project ? `Nothing has happened in ${project} yet.` : 'Nothing has happened yet.'}</p>
      ) : (
        days.map((d, i) => (
          <div key={d.label} role="group" aria-label={d.label}>
            {/* One day needs no heading when it is today: the times say enough. */}
            {(days.length > 1 || d.label !== 'Today') && <p className={`px-2.5 pb-1.5 text-xs font-semibold text-dim ${i > 0 ? 'pt-4' : 'pt-1'}`}>{d.label}</p>}
            <ul>
              {d.items.map((item) => (
                <Row key={item.id} item={item} showProject={!project} />
              ))}
            </ul>
          </div>
        ))
      )}
      <p className={`${FINE} flex max-w-[80ch] flex-wrap items-center gap-x-3 gap-y-1 pt-2`}>
        {all.length > FIRST && !open && (
          <button type="button" onClick={() => setOpen(true)} className="sf-tap font-medium text-ink underline decoration-line-2 underline-offset-2 hover:decoration-ink">
            Show all {all.length} lines
          </button>
        )}
        {open && more && (
          <button type="button" onClick={() => setStep(step + 1)} className="font-medium text-ink underline decoration-line-2 underline-offset-2 hover:decoration-ink">
            Show older
          </button>
        )}
        <span>
          {open && data.events.length >= limit ? `These are the newest ${data.events.length.toLocaleString('en-US')} events. ` : ''}
          Every event is chained to the one before it, so an edit shows.{' '}
          <Link href={project ? `/ledger?project=${encodeURIComponent(project)}` : '/ledger'} className="underline decoration-line-2 underline-offset-2 hover:text-ink">
            Open the full record
          </Link>
        </span>
      </p>
    </section>
  );
}
