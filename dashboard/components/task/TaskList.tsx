'use client';

// The project's tasks beside the one you are reading, grouped by what they need, so you can move
// between them without going back to the list.

import { SkeletonRows } from '../Skeleton';
import Link from 'next/link';
import { useState } from 'react';
import type { OrchestrationView, TaskRow } from '@api/types.ts';
import { waitingPrs } from '../../lib/inbox';
import { taskGroup } from '../../lib/tasks';
import { ago } from '../../lib/format';
import { taskOutcome } from '../../lib/pipeline';
import { useApi } from '../useApi';
import { doing } from '../../lib/watch';
import { useRunFeed } from './useRunFeed';
import { Ban, Check, CircleAlert, Eye, FileText, GitPullRequest, Sparkles, type LucideIcon } from 'lucide-react';

type Who = 'you' | 'bad' | 'agent' | 'masna' | 'ok' | 'off';
const INK: Record<Who, string> = { you: 'text-you', bad: 'text-bad', agent: 'text-agent', masna: 'text-masna', ok: 'text-ok', off: 'text-faint' };
const DOT: Record<Who, string> = { you: 'bg-you', bad: 'bg-bad', agent: 'bg-agent', masna: 'bg-masna', ok: 'bg-ok', off: 'bg-faint' };
type Waiting = ReadonlySet<number>;
// The same groups as the Inbox and the Tasks table: a task whose pull request waits for you needs you.
const GROUPS: { title: string; who: Who; has(t: TaskRow, w: Waiting): boolean }[] = [
  { title: 'Needs you', who: 'you', has: (t, w) => taskGroup(t, w) === 'needs' && t.state !== 'stuck' },
  { title: 'Stuck', who: 'bad', has: (t) => t.state === 'stuck' },
  { title: 'Agents are working', who: 'agent', has: (t, w) => taskGroup(t, w) === 'working' },
  { title: 'Done', who: 'ok', has: (t) => t.state === 'done' },
  { title: 'Cancelled', who: 'off', has: (t) => t.state === 'cancelled' },
];

/** A row's icon and the line over its title: what is asked, or what is happening. Finished tasks have no line. */
function kind(t: TaskRow, waiting: Waiting): { icon: LucideIcon; who: Who; kicker: string | null } {
  if (t.state === 'plan_review') return { icon: FileText, who: 'you', kicker: 'Approve the plan' };
  if (t.state === 'test_review') return { icon: FileText, who: 'you', kicker: 'Check the tests' };
  if (t.state === 'stuck') return { icon: CircleAlert, who: 'bad', kicker: 'Stuck' };
  if (t.state === 'done') return { icon: Check, who: 'ok', kicker: null };
  if (t.state === 'cancelled') return { icon: Ban, who: 'off', kicker: null };
  if (t.state === 'pr_open' && t.prNumber && waiting.has(t.prNumber)) return { icon: GitPullRequest, who: 'you', kicker: 'Review and merge' };
  if (t.state === 'pr_open') return { icon: GitPullRequest, who: 'masna', kicker: 'PR open' };
  return { icon: Sparkles, who: 'agent', kicker: taskOutcome(t) };
}

/** What a running task's agent is doing, and the way to watch it. */
function LiveLine({ project, task, run, onWatch }: { project: string; task: number; run: number; onWatch?: () => void }) {
  const feed = useRunFeed(task, run);
  return (
    <Link
      href={`/p/${encodeURIComponent(project)}/tasks/${task}?run=${run}`}
      onClick={(e) => {
        if (!onWatch) return;
        e.preventDefault();
        onWatch();
      }}
      title="Watch the agent"
      className="flex items-center gap-1.5 text-xs text-agent hover:underline"
    >
      <Eye aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{doing(feed.run)}</span>
    </Link>
  );
}

export function TaskList({ project, current, now, onWatch }: { project: string; current: number; now: number; onWatch?: (run: number) => void }) {
  const { data } = useApi<TaskRow[]>(`/api/projects/${encodeURIComponent(project)}/tasks`, { project, runs: true });
  // Which pull requests wait for a person; until this loads, a task counts as waiting only by its own state.
  const marks = useApi<OrchestrationView>(`/api/projects/${encodeURIComponent(project)}/orchestration`, { project, runs: true, jobs: true });
  const waiting = waitingPrs(marks.data?.items ?? []);
  const [q, setQ] = useState('');
  if (!data) return <div role="status"><span className="sr-only">Loading tasks</span><SkeletonRows rows={4} bare /></div>;
  const shown = data.filter((t) => !q || `${t.id} ${t.title}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <nav aria-label="Tasks in this project" className="flex flex-col gap-px px-2 pt-2 pb-3.5">
      <div className="px-0.5 pb-1">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search tasks"
          aria-label="Search tasks"
          className="h-[30px] w-full rounded-md bg-sunk px-2.5 text-[13px] ring-1 ring-line ring-inset placeholder:text-faint"
        />
      </div>
      {GROUPS.map((g) => {
        const items = shown.filter((t) => g.has(t, waiting));
        if (!items.length) return null;
        return (
          <section key={g.title} aria-label={g.title}>
            <h2 className="flex items-center gap-2 px-2.5 pt-3 pb-[5px] text-xs font-medium text-dim">
              <span aria-hidden className={`size-[7px] rounded-full ${DOT[g.who]}`} />
              {g.title}
              <span className="mono font-normal text-faint">{items.length}</span>
            </h2>
            <ul className="flex flex-col gap-px">
              {items.map((t) => {
                const here = t.id === current;
                const k = kind(t, waiting);
                const quiet = k.kicker === null;
                return (
                  <li key={t.id} className={`rounded-lg ${here ? 'bg-sunk ring-1 ring-line ring-inset' : 'hover:bg-sunk/60'}`}>
                    <Link href={`/p/${encodeURIComponent(project)}/tasks/${t.id}`} aria-current={here ? 'page' : undefined} className="flex items-start gap-2.5 rounded-lg px-2.5 py-[9px] focus-visible:-outline-offset-2">
                      <k.icon aria-hidden className={`mt-px size-[15px] shrink-0 ${INK[k.who]}`} strokeWidth={1.75} />
                      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                        {k.kicker && (
                          <span className={`flex justify-between gap-2 text-xs font-medium ${INK[k.who]}`}>
                            {k.kicker}
                            <span className="font-normal text-faint">{ago(t.updatedAt, now)}</span>
                          </span>
                        )}
                        <span className={`text-[13px] leading-[1.35] ${quiet ? 'font-[450] text-dim' : 'font-medium text-ink'}`}>{t.title}</span>
                        <span className="text-xs text-dim">
                          {project} #{t.id}
                          {quiet && ` · ${taskOutcome(t).toLowerCase().replace('masna', 'Masna')} · ${ago(t.updatedAt, now)}`}
                        </span>
                      </span>
                    </Link>
                    {t.liveRun !== undefined && (
                      <div className="pr-2.5 pb-2.5 pl-[35px]">
                        <LiveLine project={project} task={t.id} run={t.liveRun} onWatch={here && onWatch ? () => onWatch(t.liveRun!) : undefined} />
                      </div>
                    )}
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
