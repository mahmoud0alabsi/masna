'use client';

// The project's tasks beside the one you are reading, grouped by what they need, so you can move
// between them without going back to the list.

import { SkeletonRows } from '../Skeleton';
import Link from 'next/link';
import { useState } from 'react';
import type { TaskRow } from '@api/types.ts';
import { ago } from '../../lib/format';
import { stagesFor, taskOutcome, type StageState } from '../../lib/pipeline';
import { useApi } from '../useApi';

const SEG: Record<StageState, string> = { done: 'bg-st-done', now: 'bg-st-working', needs: 'bg-amber', stuck: 'bg-st-stuck', skipped: 'bg-line', todo: 'bg-line' };
const GROUPS: { title: string; has(t: TaskRow): boolean }[] = [
  { title: 'Needs you', has: (t) => t.state === 'plan_review' },
  { title: 'Stuck', has: (t) => t.state === 'stuck' },
  { title: 'Running', has: (t) => !['plan_review', 'stuck', 'done', 'cancelled'].includes(t.state) },
  { title: 'Done', has: (t) => t.state === 'done' },
  { title: 'Cancelled', has: (t) => t.state === 'cancelled' },
];

export function TaskList({ project, current, now }: { project: string; current: number; now: number }) {
  const { data } = useApi<TaskRow[]>(`/api/projects/${encodeURIComponent(project)}/tasks`, { project, runs: true });
  const [q, setQ] = useState('');
  if (!data) return <div role="status"><span className="sr-only">Loading tasks</span><SkeletonRows rows={4} bare /></div>;
  const shown = data.filter((t) => !q || `${t.id} ${t.title}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <nav aria-label="Tasks in this project" className="flex flex-col">
      <div className="p-4">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search tasks"
          aria-label="Search tasks"
          className="w-full rounded-md border border-line bg-bg px-3 py-2 text-sm"
        />
      </div>
      {GROUPS.map((g) => {
        const items = shown.filter(g.has);
        if (!items.length) return null;
        return (
          <section key={g.title} aria-label={g.title}>
            <h2 className="border-b border-line px-4 pt-3 pb-2 text-xs font-semibold text-dim">
              {g.title} <span className="mono">{items.length}</span>
            </h2>
            <ul>
              {items.map((t) => {
                const here = t.id === current;
                return (
                  <li key={t.id}>
                    <Link
                      href={`/p/${encodeURIComponent(project)}/tasks/${t.id}`}
                      aria-current={here ? 'page' : undefined}
                      className={`flex flex-col gap-1.5 border-b border-l-4 border-b-line px-4 py-3 hover:bg-raise ${here ? `bg-raise ${t.state === 'plan_review' ? 'border-l-amber' : t.state === 'stuck' ? 'border-l-st-stuck' : 'border-l-st-working'}` : 'border-l-transparent'}`}
                    >
                      <span className="text-sm font-semibold text-ink">{t.title}</span>
                      <span className="text-xs text-dim">
                        #{t.id} · {taskOutcome(t).toLowerCase()} · {ago(t.updatedAt, now)}
                      </span>
                      <span aria-hidden className="flex gap-1">
                        {stagesFor(t).map((s) => (
                          <span key={s.id} className={`h-1 w-5 rounded-full ${SEG[s.state]}`} />
                        ))}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </nav>
  );
}
