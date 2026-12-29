'use client';

// The Inbox's list beside the task you are reading: what needs you, what the agents are on and what
// finished this week, with this task's row marked, so you can move between them (J and K too)
// without going back.

import { Eye } from 'lucide-react';
import Link from 'next/link';
import { useContext, useMemo } from 'react';
import { inboxOf, type InboxRow } from '../../lib/inbox';
import { needsYouTotal } from '../../lib/nav';
import { inboxHref, taskHref } from '../../lib/route';
import { doing } from '../../lib/watch';
import { InboxList } from '../home/InboxList';
import { MemoryNotes } from '../workflow/MemoryNotes';
import { InboxSkeleton } from '../home/InboxSkeleton';
import { useProjects } from '../LiveProvider';
import { State } from '../State';
import { InboxSelect, useInbox } from '../useInbox';
import { useRunFeed } from './useRunFeed';

/** What a running task's agent is doing, and the way to watch it. */
function LiveLine({ project, task, num, run, onWatch }: { project: string; task: number; num: number; run: number; onWatch?: () => void }) {
  const feed = useRunFeed(task, run);
  return (
    <div className="pr-2.5 pb-2.5 pl-[38px]">
      <Link
        href={`${taskHref(project, num)}?run=${run}`}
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
    </div>
  );
}

export function TaskList({ project, current, loading = false, now, onWatch, onOpen }: {
  project: string;
  current: number;
  /** The open task is still being read: its row says so. */
  loading?: boolean;
  now: number;
  onWatch?: (run: number) => void;
  /** On a task's own page: opens another task in place, so the list is not drawn again. */
  onOpen?: (task: number) => void;
}) {
  const projects = useProjects();
  const ids = useMemo(() => [project], [project]);
  const { sources, error } = useInbox(ids);
  // Inside the Inbox a row opens in the pane beside the list; on a task's own page it goes to that task's page.
  const select = useContext(InboxSelect);
  const open = select ?? onOpen;
  if (!sources)
    return error ? (
      <State kind="error" text={error} />
    ) : (
      <div className="px-2 pt-1.5 pb-3.5">
        <InboxSkeleton notice={select !== null} />
      </div>
    );
  const inTask = (r: InboxRow) => (select && r.task !== undefined ? `${inboxHref(project)}?task=${r.num}` : r.href);
  return (
    <nav aria-label="Inbox" className="flex min-h-full flex-col px-2 pt-1.5 pb-3.5">
      <MemoryNotes project={project} className="mb-2" />
      <InboxList
        inbox={inboxOf(sources, now)}
        needsYou={needsYouTotal(projects, project)}
        now={now}
        selected={current}
        busy={loading}
        keys
        hrefOf={inTask}
        onOpen={open ? (r) => open(r.num!) : undefined}
        extra={(r) => (r.liveRun !== undefined && r.task !== undefined ? <LiveLine project={project} task={r.task} num={r.num!} run={r.liveRun} onWatch={r.num === current && onWatch ? () => onWatch(r.liveRun!) : undefined} /> : null)}
      />
    </nav>
  );
}
