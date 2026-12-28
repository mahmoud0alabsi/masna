'use client';

// Every task of a project in one table, grouped by whose turn it is: Needs you, Agents are
// working, Done. The groups follow the same rule as the Inbox, so a task that waits for you there
// waits for you here. Open is the default view: what is on its way, and what finished this week.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { SkippedView, TaskRow } from '@api/types.ts';
import { riskChip } from '../../lib/chip';
import { ago, durationText, usd } from '../../lib/format';
import { waitingPrs } from '../../lib/inbox';
import { RISK_LABEL } from '../../lib/reasons';
import { prsHref, taskHref, tasksHref } from '../../lib/route';
import { doneSummary, inTaskView, matchesSearch, stepProgress, TASK_GROUPS, TASK_VIEWS, taskGroup, taskViewCount, taskViewFrom, whereItIs, type Actor, type ListPr, type TaskGroup, type TaskView } from '../../lib/tasks';
import { externalLabel, safeHttp } from '../../lib/words';
import { Chip } from '../Chip';
import { useProjects } from '../LiveProvider';
import { State } from '../State';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';
import { useApi } from '../useApi';
import { useInbox } from '../useInbox';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';
import { useRoute } from '../useRoute';
import { NewTaskForm } from './NewTask';

const VIEW_NAME: Record<TaskView, string> = { open: 'Open', done: 'Done', all: 'All' };

const INK: Record<Actor, string> = { you: 'text-you', bad: 'text-bad', agent: 'text-agent', masna: 'text-masna', ok: 'text-ok', off: 'text-faint' };
const DOT: Record<Actor, string> = { you: 'bg-you', bad: 'bg-bad', agent: 'bg-agent', masna: 'bg-masna', ok: 'bg-ok', off: 'bg-faint' };
const GROUP: Record<TaskGroup, { title: string; who: Actor }> = {
  needs: { title: 'Needs you', who: 'you' },
  working: { title: 'Agents are working', who: 'agent' },
  done: { title: 'Done', who: 'ok' },
  cancelled: { title: 'Cancelled', who: 'off' },
};

const TH = 'px-2.5 pt-1 pb-1.5 text-left text-xs font-medium text-faint whitespace-nowrap';
const TD = 'border-t border-line px-2.5 py-[9px] align-middle';
const NUM = 'text-right whitespace-nowrap text-dim tabular-nums';

/** "Your review PR #31", "Stuck at build", "Building ▬ step 4 of 9": a few words in the colour of whoever acts. */
function Where({ t, where }: { t: TaskRow; where: ReturnType<typeof whereItIs> }) {
  const step = stepProgress(t);
  // A stuck task says where it stopped; the whole reason is on its page and in the tooltip.
  const detail = t.state === 'stuck' ? (step ? `at ${step.title.toLowerCase()}` : '') : where.detail;
  return (
    <span title={t.state === 'stuck' ? (t.stuckReason ?? undefined) : undefined}>
      <span className={`mr-1.5 text-[12.5px] font-semibold ${INK[where.actor]}`}>{where.label}</span>
      {where.actor === 'agent' && step ? (
        <>
          <span aria-hidden className="mx-1 inline-block h-1 w-[54px] overflow-hidden rounded-sm bg-sunk align-middle">
            <span className="block h-full rounded-sm bg-agent" style={{ width: `${Math.round((step.n / step.of) * 100)}%` }} />
          </span>{' '}
          step {step.n} of {step.of}
        </>
      ) : (
        detail
      )}
    </span>
  );
}

function Row({ t, where, risk, first, now }: { t: TaskRow; where: ReturnType<typeof whereItIs>; risk?: string; first: boolean; now: number }) {
  const router = useRouter();
  const href = taskHref(t.project, t.num);
  const top = first ? 'border-t-0' : '';
  return (
    <tr
      // The title is the real link (keyboard, new tab); a click anywhere else on the row follows it.
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('a')) router.push(href);
      }}
      className="cursor-pointer hover:bg-sunk/60"
    >
      <td className={`${TD} ${top}`}>
        <div className="flex items-baseline">
          <span className="mono mr-2.5 shrink-0 text-xs text-faint">#{t.num}</span>
          <span className="flex min-w-0 flex-col gap-0.5">
            {/* Where the task came from (its Linear issue or board card) is in the tooltip and on its page. */}
            <Link href={href} title={[t.title, externalLabel(t)].filter(Boolean).join(' · ')} className="truncate text-ink hover:underline max-md:-my-2.5 max-md:py-2.5 max-md:whitespace-normal">
              {t.title}
            </Link>
            <span className="text-[12.5px] md:hidden">
              <Where t={t} where={where} />
            </span>
          </span>
        </div>
      </td>
      <td className={`${TD} ${top} hidden truncate md:table-cell`}>
        <Where t={t} where={where} />
      </td>
      <td className={`${TD} ${top} hidden sm:table-cell`}>{risk && RISK_LABEL[risk as keyof typeof RISK_LABEL] && <Chip tone={riskChip(risk)}>{risk === 'medium' ? 'Medium' : RISK_LABEL[risk as keyof typeof RISK_LABEL]}</Chip>}</td>
      <td className={`${TD} ${top} ${NUM} hidden lg:table-cell`}>{t.agentMs === undefined ? '' : durationText(t.agentMs)}</td>
      <td className={`${TD} ${top} ${NUM} hidden sm:table-cell`}>{t.costUsd === undefined ? '' : usd(t.costUsd)}</td>
      <td className={`${TD} ${top} ${NUM}`}>{ago(t.updatedAt, now)}</td>
    </tr>
  );
}

/** Labelled Linear issues nothing started for, so a forgotten assignee does not look like a fault. */
function Skipped({ issues }: { issues: SkippedView['issues'] }) {
  if (!issues.length) return null;
  const shown = issues.slice(0, 5);
  return (
    <p className="text-xs text-dim">
      {issues.length === 1 ? '1 labelled issue skipped' : `${issues.length} labelled issues skipped`}: not assigned to you.{' '}
      {shown.map((i) => (
        <a key={i.key} href={safeHttp(i.url) ?? undefined} title={i.title} target="_blank" rel="noreferrer" className="mono mr-2 underline underline-offset-2 hover:text-ink">
          {i.key}
        </a>
      ))}
      {issues.length > shown.length && `and ${issues.length - shown.length} more`}
    </p>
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
  const skipped = useApi<SkippedView>(project ? `/api/projects/${encodeURIComponent(project)}/skipped` : null, { project: project ?? '', jobs: true }).data?.issues ?? [];

  if (!route || !project) return <State kind="loading" layout="table" />;
  if (error && !sources) return <State kind="error" text={error} />;
  if (!sources) return <State kind="loading" text="Loading tasks…" layout="table" />;

  const { tasks, view: marks, prs } = sources[0];
  const waiting = waitingPrs(marks.items);
  const prOf = new Map<number, ListPr>((prs ?? []).map((r) => [r.decision.prNumber, r]));
  const view = taskViewFrom(show);
  const found = tasks.filter((t) => matchesSearch(t, q));
  const rows = found.filter((t) => inTaskView(t, view, now, waiting)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  // Pull requests nobody wrote a task for: the gate judges them too, on their own page.
  const loose = (prs ?? []).filter((r) => r.taskId === null && (!r.outcome || r.outcome.state === 'open')).length;
  const canCreate = (projects ?? []).some((p) => p.id === project && p.pipeline);
  const summary = doneSummary(tasks);
  const home = tasksHref(project);
  const closeNew = () => {
    setCreating(false);
    history.replaceState(null, '', home);
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <h1 className="sr-only">Tasks in {project}</h1>
      {error && <State kind="error" text={error} />}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <div role="group" aria-label="Show tasks" className="inline-flex gap-0.5 rounded-lg bg-sunk p-0.5 shadow-[inset_0_0_0_1px_var(--line)]">
          {TASK_VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setShow(v === 'open' ? '' : v)}
              className={`rounded-md px-[11px] py-[3px] text-[13px] font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-masna ${view === v ? 'bg-panel text-ink shadow-[0_0_0_1px_var(--line-2)]' : 'text-dim hover:text-ink'}`}
            >
              {VIEW_NAME[v]}
              {v !== 'all' && <span className="ml-1.5 font-medium text-faint">{taskViewCount(found, v)}</span>}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search tasks"
          aria-label="Search tasks"
          className="h-[30px] w-full rounded-lg bg-sunk px-2.5 text-[13px] ring-1 ring-line ring-inset placeholder:text-faint sm:w-52"
        />
        {summary && <p className="text-xs text-dim sm:ml-auto">{summary}</p>}
      </div>
      <Skipped issues={skipped} />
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
        <State kind="empty" text={q ? 'No task matches this search.' : view === 'done' ? 'No task is done yet.' : 'No open tasks, and none finished this week.'} />
      ) : (
        // Fixed columns: the task takes the room the others leave, and they keep their places from group to group.
        <table className="w-full table-fixed border-collapse text-[13.5px]">
          <thead>
            <tr>
              <th scope="col" className={TH}>
                Task
              </th>
              <th scope="col" className={`${TH} hidden w-[25%] md:table-cell`}>
                Where it is
              </th>
              <th scope="col" className={`${TH} hidden w-20 sm:table-cell lg:w-[9%]`}>
                Risk
              </th>
              <th scope="col" className={`${TH} hidden w-[8%] text-right lg:table-cell`}>
                Agent time
              </th>
              <th scope="col" className={`${TH} hidden w-[4.5rem] text-right sm:table-cell lg:w-[7%]`}>
                Cost
              </th>
              <th scope="col" className={`${TH} w-[5.5rem] text-right lg:w-[9%]`}>
                Updated
              </th>
            </tr>
          </thead>
          {TASK_GROUPS.map((g) => {
            const items = rows.filter((t) => taskGroup(t, waiting) === g);
            if (!items.length) return null;
            const title = view === 'open' && (g === 'done' || g === 'cancelled') ? `${GROUP[g].title} this week` : GROUP[g].title;
            return (
              <tbody key={g}>
                <tr>
                  {/* One cell, not a span over all six: columns hidden on a small screen would come back as empty ones. */}
                  <th scope="rowgroup" className="px-2.5 pt-[18px] pb-[9px] text-left text-xs font-semibold whitespace-nowrap text-dim">
                    <span aria-hidden className={`mr-2 inline-block size-[7px] rounded-full ${DOT[GROUP[g].who]}`} />
                    {title}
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
      <p className="py-1 text-xs text-dim">
        {view === 'open' && found.length > rows.length && (
          <>
            Tasks that finished more than a week ago are under{' '}
            <button type="button" onClick={() => setShow('done')} className="sf-tap underline underline-offset-2 hover:text-ink">
              Done
            </button>
            .{' '}
          </>
        )}
        <Link href={prsHref(project)} className="underline-offset-2 hover:text-ink hover:underline">
          Pull requests without a task{loose > 0 ? ` (${loose} open)` : ''}
        </Link>
      </p>
      <Dialog open={creating} onOpenChange={(o) => (o ? setCreating(true) : closeNew())}>
        <DialogContent className="sm:max-w-xl">
          <DialogTitle>New task in {project}</DialogTitle>
          <NewTaskForm fixedProject={project} onCancel={closeNew} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
