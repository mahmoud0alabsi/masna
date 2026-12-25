'use client';

// Every task of a project in one table, grouped by whose turn it is: Needs you, Agents are
// working, Done. The groups follow the same rule as the Inbox, so a task that waits for you there
// waits for you here.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { TaskRow } from '@api/types.ts';
import { PILL_TAB, riskChip } from '../../lib/chip';
import { ago, usd } from '../../lib/format';
import { waitingPrs } from '../../lib/inbox';
import { RISK_LABEL } from '../../lib/reasons';
import { prsHref, taskHref, tasksHref } from '../../lib/route';
import { matchesFilter, matchesSearch, TASK_GROUPS, taskGroup, whereItIs, type Actor, type ListPr, type TaskFilter, type TaskGroup } from '../../lib/tasks';
import { externalLabel } from '../../lib/words';
import { Chip } from '../Chip';
import { useProjects } from '../LiveProvider';
import { State } from '../State';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';
import { useInbox } from '../useInbox';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';
import { useRoute } from '../useRoute';
import { NewTaskForm } from './NewTask';

const FILTERS: { key: Exclude<TaskFilter, 'default'>; label: string }[] = [
  { key: 'needs', label: 'Needs you' },
  { key: 'running', label: 'Working' },
  { key: 'stuck', label: 'Stuck' },
  { key: 'done', label: 'Done' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'all', label: 'All' },
];

const INK: Record<Actor, string> = { you: 'text-you', bad: 'text-bad', agent: 'text-agent', masna: 'text-masna', ok: 'text-ok', off: 'text-faint' };
const DOT: Record<Actor, string> = { you: 'bg-you', bad: 'bg-bad', agent: 'bg-agent', masna: 'bg-masna', ok: 'bg-ok', off: 'bg-faint' };
const GROUP: Record<TaskGroup, { title: string; who: Actor }> = {
  needs: { title: 'Needs you', who: 'you' },
  working: { title: 'Agents are working', who: 'agent' },
  done: { title: 'Done', who: 'ok' },
  cancelled: { title: 'Cancelled', who: 'off' },
};

const TH = 'px-2.5 pt-1 pb-1.5 text-left text-xs font-medium text-faint';
const TD = 'border-t border-line px-2.5 py-[9px] align-middle';
const NUM = 'text-right whitespace-nowrap text-dim tabular-nums';

function Row({ t, where, risk, first, now }: { t: TaskRow; where: ReturnType<typeof whereItIs>; risk?: string; first: boolean; now: number }) {
  const router = useRouter();
  const href = taskHref(t.project, t.id);
  const top = first ? 'border-t-0' : '';
  const from = externalLabel(t);
  const status = (
    <>
      <span className={`text-[12.5px] font-semibold ${INK[where.actor]}`}>{where.label}</span>
      {where.detail && <span className="text-dim"> {where.detail}</span>}
    </>
  );
  return (
    <tr
      // The title is the real link (keyboard, new tab); a click anywhere else on the row follows it.
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('a')) router.push(href);
      }}
      className="cursor-pointer hover:bg-sunk/60"
    >
      <td className={`${TD} ${top}`}>
        <div className="flex items-baseline gap-2.5">
          <span className="mono shrink-0 text-xs text-faint">#{t.id}</span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <Link href={href} className="font-medium text-ink hover:underline">
              {t.title}
            </Link>
            {from && <span className="text-xs text-faint">{from}</span>}
            <span className="line-clamp-2 text-[12.5px] md:hidden">{status}</span>
          </span>
        </div>
      </td>
      <td className={`${TD} ${top} hidden max-w-[22rem] md:table-cell`}>
        <span className="line-clamp-2" title={where.detail.length > 60 ? where.detail : undefined}>
          {status}
        </span>
      </td>
      <td className={`${TD} ${top} hidden sm:table-cell`}>{risk && RISK_LABEL[risk as keyof typeof RISK_LABEL] && <Chip tone={riskChip(risk)}>{risk === 'medium' ? 'Medium' : RISK_LABEL[risk as keyof typeof RISK_LABEL]}</Chip>}</td>
      <td className={`${TD} ${top} ${NUM} mono hidden text-[12.5px] sm:table-cell`}>{t.costUsd === undefined ? '' : usd(t.costUsd)}</td>
      <td className={`${TD} ${top} ${NUM}`}>{ago(t.updatedAt, now)}</td>
    </tr>
  );
}

export function Tasks() {
  const route = useRoute();
  const project = route?.kind === 'project' || route?.kind === 'newTask' ? (route.project ?? null) : null;
  const [creating, setCreating] = useState(false);
  useEffect(() => setCreating(route?.kind === 'newTask' && Boolean(route.project)), [route]);
  const projects = useProjects();
  const now = useNow(30_000);
  const [show, setShow] = useQueryParam('filter', '');
  const [q, setQ] = useQueryParam('q', '');
  const { sources, error } = useInbox(project ? [project] : null);

  if (!route || !project) return <State kind="loading" layout="list" />;
  if (error && !sources) return <State kind="error" text={error} />;
  if (!sources) return <State kind="loading" text="Loading tasks…" layout="list" />;

  const { tasks, view, prs } = sources[0];
  const waiting = waitingPrs(view.items);
  const prOf = new Map<number, ListPr>((prs ?? []).map((r) => [r.decision.prNumber, r]));
  const filter: TaskFilter = FILTERS.some((f) => f.key === show) ? (show as TaskFilter) : 'default';
  const found = tasks.filter((t) => matchesSearch(t, q));
  const rows = found.filter((t) => matchesFilter(t, filter, now, waiting)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const hidden = filter === 'default' ? found.length - rows.length : 0;
  // Pull requests nobody wrote a task for: the gate judges them too, on their own page.
  const loose = (prs ?? []).filter((r) => r.taskId === null && (!r.outcome || r.outcome.state === 'open')).length;
  const canCreate = (projects ?? []).some((p) => p.id === project && p.pipeline);
  const home = tasksHref(project);
  const closeNew = () => {
    setCreating(false);
    history.replaceState(null, '', home);
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-3.5">
      <h1 className="sr-only">Tasks in {project}</h1>
      {error && <State kind="error" text={error} />}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <ToggleGroup type="single" spacing={1} value={filter === 'default' ? '' : filter} onValueChange={(v) => setShow(v)} aria-label="Show tasks" className="flex flex-wrap justify-start gap-1.5">
          {FILTERS.map((f) => (
            <ToggleGroupItem key={f.key} value={f.key} className={PILL_TAB}>
              {f.label} <span className="mono text-faint">{found.filter((t) => matchesFilter(t, f.key, now, waiting)).length}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search tasks"
          aria-label="Search tasks"
          className="h-[30px] w-full rounded-md bg-sunk px-2.5 text-[13px] ring-1 ring-line ring-inset placeholder:text-faint sm:w-52"
        />
        <Link href={prsHref(project)} className="text-[12.5px] text-dim underline-offset-2 hover:text-ink hover:underline sm:ml-auto">
          Pull requests without a task{loose > 0 ? ` (${loose} open)` : ''}
        </Link>
      </div>
      {hidden > 0 && (
        <p className="text-xs text-dim">
          Done and cancelled tasks older than 7 days are hidden.{' '}
          <button type="button" onClick={() => setShow('all')} className="text-masna underline underline-offset-2">
            Show all
          </button>
        </p>
      )}
      {tasks.length === 0 ? (
        <State kind="empty" text={canCreate ? 'No tasks yet. Write one with New task, or label a Linear issue or move a board card to Ready for Masna.' : 'No tasks yet. Turn tasks on for this project in its settings to start writing them.'}>
          {canCreate && (
            <div className="mt-3">
              <Button asChild>
                <Link href={`${home}/new`}>New task</Link>
              </Button>
            </div>
          )}
        </State>
      ) : rows.length === 0 ? (
        <State kind="empty" text={q ? 'No task matches this search.' : 'No tasks match this filter.'} />
      ) : (
        <table className="w-full border-collapse text-[13.5px]">
          <thead>
            <tr>
              <th scope="col" className={TH}>
                Task
              </th>
              <th scope="col" className={`${TH} hidden md:table-cell`}>
                Where it is
              </th>
              <th scope="col" className={`${TH} hidden sm:table-cell`}>
                Risk
              </th>
              <th scope="col" className={`${TH} hidden text-right sm:table-cell`}>
                Cost
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Updated
              </th>
            </tr>
          </thead>
          {TASK_GROUPS.map((g) => {
            const items = rows.filter((t) => taskGroup(t, waiting) === g);
            if (!items.length) return null;
            const title = g === 'done' && filter === 'default' ? 'Done in the last 7 days' : GROUP[g].title;
            return (
              <tbody key={g}>
                <tr>
                  <th scope="rowgroup" colSpan={5} className="px-2.5 pt-[18px] pb-1 text-left text-xs font-semibold text-dim">
                    <span aria-hidden className={`mr-2 inline-block size-[7px] rounded-full ${DOT[GROUP[g].who]}`} />
                    {title} <span className="mono font-normal text-faint">{items.length}</span>
                  </th>
                </tr>
                {items.map((t, i) => (
                  <Row key={t.id} t={t} where={whereItIs(t, waiting, t.prNumber ? prOf.get(t.prNumber) : undefined)} risk={t.prNumber ? prOf.get(t.prNumber)?.decision.finalTier : undefined} first={i === 0} now={now} />
                ))}
              </tbody>
            );
          })}
        </table>
      )}
      <Dialog open={creating} onOpenChange={(o) => (o ? setCreating(true) : closeNew())}>
        <DialogContent className="sm:max-w-xl">
          <DialogTitle>New task in {project}</DialogTitle>
          <NewTaskForm fixedProject={project} onCancel={closeNew} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
