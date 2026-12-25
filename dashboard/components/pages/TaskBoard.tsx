'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Columns3, Rows3 } from 'lucide-react';
import type { TaskRow } from '@api/types.ts';
import { ago } from '../../lib/format';
import { matchesFilter, stagesFor, stageTone, taskOutcome, type TaskFilter } from '../../lib/pipeline';
import type { Tone } from '../../lib/projects';
import { nextStep } from '../../lib/tasks';
import { externalLabel, safeHttp } from '../../lib/words';
import { readTasksView, TASKS_VIEW_KEY, type TasksView } from '../../lib/viewPref';
import { useProjects } from '../LiveProvider';
import { WorkflowDots } from '../WorkflowDots';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';
import { NewTaskForm } from './NewTask';
import { State } from '../State';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';
import { useRoute } from '../useRoute';

const FILTERS: { key: Exclude<TaskFilter, 'default'>; label: string }[] = [
  { key: 'needs', label: 'Needs you' },
  { key: 'running', label: 'Running' },
  { key: 'stuck', label: 'Stuck' },
  { key: 'done', label: 'Done' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'all', label: 'All' },
];
const INNER = 'relative z-10 hover:text-ink hover:underline underline-offset-2';

const NOW: Record<Tone, string> = { done: 'text-st-done', working: 'text-st-working', needs: 'text-st-needs', stuck: 'text-st-stuck', idle: 'text-dim' };
const STEP_BTN = { needs: 'bg-amber text-on-accent hover:opacity-90', stuck: 'border border-st-stuck/50 text-st-stuck hover:bg-st-stuck/10', plain: 'border border-line bg-panel text-ink hover:bg-raise', link: 'text-dim hover:text-ink hover:underline underline-offset-2' };
const COLS = 'md:grid-cols-[3rem_minmax(0,1fr)_auto_11rem_7rem_4rem]';

function Row({ t, showProject, now }: { t: TaskRow; showProject: boolean; now: number }) {
  const p = encodeURIComponent(t.project);
  const linear = safeHttp(t.linearUrl);
  const stages = stagesFor(t);
  const at = stages.find((s) => s.state === 'now' || s.state === 'needs' || s.state === 'stuck');
  const tone: Tone = at ? stageTone(at.state) : t.state === 'done' ? 'done' : 'idle';
  const step = nextStep(t);
  return (
    <li className={`relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 last:border-b-0 hover:bg-raise/50 ${COLS}`}>
      <span className="mono hidden text-sm text-dim md:block">#{t.id}</span>
      <div className="flex min-w-0 flex-col">
        <Link
          href={`/p/${p}/tasks/${t.id}`}
          className="truncate text-sm font-medium text-ink after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-st-working"
        >
          <span className="mono text-dim md:hidden">#{t.id} </span>
          {t.title}
        </Link>
        <span className="flex flex-wrap gap-x-2 text-xs text-dim">
          {showProject && <span>{t.project}</span>}
          {externalLabel(t) ? (
            linear ? (
              <a href={linear} target="_blank" rel="noreferrer" className={INNER}>
                {externalLabel(t)}
              </a>
            ) : (
              <span>{externalLabel(t)}</span>
            )
          ) : (
            <span>Dashboard</span>
          )}
        </span>
      </div>
      <span className="relative z-10 col-span-2 md:col-span-1">
        <WorkflowDots stages={stages} />
      </span>
      <span className={`truncate text-sm font-medium ${NOW[tone]}`} title={taskOutcome(t)}>
        {taskOutcome(t)}
      </span>
      <span className="relative z-10 justify-self-start md:justify-self-end">
        {step && (
          <Link href={step.href} className={`inline-flex h-8 items-center whitespace-nowrap rounded-lg px-3 text-sm font-medium ${STEP_BTN[step.tone]}`}>
            {step.label}
          </Link>
        )}
      </span>
      <span className="hidden text-right text-sm text-dim md:block" title={`Updated ${ago(t.updatedAt, now)}`}>
        {ago(t.createdAt, now)}
      </span>
    </li>
  );
}

type Col = { key: string; title: string; states: TaskRow['state'][]; tone: string };

const COLUMNS: Col[] = [
  { key: 'planning', title: 'Planning', states: ['new', 'planning'], tone: 'border-l-st-working' },
  { key: 'review', title: 'Your review', states: ['plan_review', 'test_review'], tone: 'border-l-st-needs' },
  { key: 'building', title: 'Building', states: ['approved', 'building'], tone: 'border-l-st-working' },
  { key: 'checking', title: 'Review', states: ['reviewing', 'fixing'], tone: 'border-l-st-working' },
  { key: 'pr', title: 'PR open', states: ['pr_open'], tone: 'border-l-st-needs' },
  { key: 'done', title: 'Done', states: ['done'], tone: 'border-l-st-done' },
];
const EXTRA: Col[] = [
  { key: 'stuck', title: 'Stuck', states: ['stuck'], tone: 'border-l-st-stuck' },
  { key: 'cancelled', title: 'Cancelled', states: ['cancelled'], tone: 'border-l-line' },
];

function Card({ t, showProject, now, tone }: { t: TaskRow; showProject: boolean; now: number; tone: string }) {
  const p = encodeURIComponent(t.project);
  const linear = safeHttp(t.linearUrl);
  return (
    <li className={`relative flex flex-col gap-1.5 rounded-md border border-l-2 border-line bg-bg p-2.5 text-sm hover:bg-raise/50 ${tone}`}>
      <span className="mono flex items-center justify-between gap-2 text-xs text-dim">
        <span>
          #{t.id}
          {showProject && <> · {t.project}</>}
        </span>
        <span>{ago(t.updatedAt, now)}</span>
      </span>
      <Link
        href={`/p/${p}/tasks/${t.id}`}
        className="font-medium text-ink after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:outline-2 focus-visible:after:outline-st-working"
      >
        {t.title}
      </Link>
      <span className="relative z-10 self-start">
        <WorkflowDots stages={stagesFor(t)} size="sm" />
      </span>
      <span className={`text-xs ${t.state === 'stuck' ? 'text-st-stuck' : 'text-dim'}`}>{taskOutcome(t)}</span>
      <span className="flex flex-wrap gap-x-2 text-xs text-dim">
        {externalLabel(t) ? (
          linear ? (
            <a href={linear} target="_blank" rel="noreferrer" className={`mono ${INNER}`}>
              {t.linearKey ?? externalLabel(t)}
            </a>
          ) : (
            <span className="mono">{t.linearKey ?? externalLabel(t)}</span>
          )
        ) : (
          <span>From the dashboard</span>
        )}
        {t.prNumber ? (
          <Link href={`/p/${p}/prs/${t.prNumber}`} className={`mono ${INNER}`}>
            PR #{t.prNumber}
          </Link>
        ) : null}
      </span>
    </li>
  );
}

/** Tasks in a column per stage; Stuck and Cancelled columns appear on request. */
function BoardView({ data, project, now }: { data: TaskRow[]; project?: string; now: number }) {
  const [show, setShow] = useQueryParam('show', '');
  const shown = new Set(show.split(',').filter(Boolean));
  const toggle = (k: string) => {
    const next = new Set(shown);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setShow([...next].join(','));
  };
  const cols = [...COLUMNS, ...EXTRA.filter((c) => shown.has(c.key))];
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {EXTRA.map((c) => (
          <button
            key={c.key}
            type="button"
            aria-pressed={shown.has(c.key)}
            onClick={() => toggle(c.key)}
            className={`h-7 rounded-full border px-3 text-sm ${shown.has(c.key) ? 'border-st-working bg-st-working/10 text-ink' : 'border-line text-dim hover:text-ink'}`}
          >
            {c.title} <span className="mono text-xs">{data.filter((t) => c.states.includes(t.state)).length}</span>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-[repeat(auto-fill,minmax(12rem,1fr))]">
        {cols.map((c) => {
          const items = data.filter((t) => c.states.includes(t.state)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          return (
            <section key={c.key} aria-labelledby={`col-${c.key}`} className="flex min-w-0 flex-col gap-2 rounded-lg border border-line bg-panel p-2.5">
              <h2 id={`col-${c.key}`} className="flex items-center justify-between px-0.5 text-xs font-semibold">
                {c.title} <span className="mono text-dim">{items.length}</span>
              </h2>
              {items.length === 0 ? (
                <p className="px-0.5 text-xs text-dim">None</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {items.map((t) => (
                    <Card key={t.id} t={t} showProject={!project} now={now} tone={c.tone} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}

/** One row per task with filters; finished tasks older than 7 days are hidden by default. */
function ListView({ data, project, now }: { data: TaskRow[]; project?: string; now: number }) {
  const [show, setShow] = useQueryParam('filter', '');
  const filter: TaskFilter = FILTERS.some((f) => f.key === show) ? (show as TaskFilter) : 'default';
  const rows = data.filter((t) => matchesFilter(t, filter, now)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const hidden = filter === 'default' ? data.length - rows.length : 0;
  return (
    <>
      <ToggleGroup type="single" spacing={1} value={filter === 'default' ? '' : filter} onValueChange={(v) => setShow(v)} aria-label="Show tasks" className="flex flex-wrap justify-start gap-1.5">
        {FILTERS.map((f) => (
          <ToggleGroupItem
            key={f.key}
            value={f.key}
            className="h-8 rounded-full border border-line bg-panel px-3.5 text-sm text-ink hover:bg-raise data-[state=on]:border-ink data-[state=on]:bg-ink data-[state=on]:text-bg"
          >
            {f.label} <span className="mono">{data.filter((t) => matchesFilter(t, f.key, now)).length}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {hidden > 0 && (
        <p className="text-xs text-dim">
          Done and cancelled tasks older than 7 days are hidden.{' '}
          <button type="button" onClick={() => setShow('all')} className="text-st-working underline underline-offset-2">
            Show all
          </button>
        </p>
      )}
      {rows.length === 0 ? (
        <State kind="empty" text="No tasks match this filter." />
      ) : (
        <ul aria-label="Tasks" className="overflow-hidden rounded-xl border border-line bg-panel">
          <li aria-hidden className={`hidden gap-x-4 border-b border-line px-4 py-2 text-xs text-dim md:grid ${COLS}`}>
            <span>Task</span>
            <span>Title</span>
            <span>Workflow</span>
            <span>Now</span>
            <span />
            <span className="text-right">Age</span>
          </li>
          {rows.map((t) => (
            <Row key={t.id} t={t} showProject={!project} now={now} />
          ))}
        </ul>
      )}
    </>
  );
}

const SWITCH = 'h-7 gap-1.5 rounded px-2 text-xs text-dim hover:bg-transparent hover:text-ink data-[state=on]:bg-raise data-[state=on]:text-ink';

function ViewSwitch({ view, onChange }: { view: TasksView; onChange(v: TasksView): void }) {
  return (
    <ToggleGroup type="single" value={view} onValueChange={(v) => v && onChange(v as TasksView)} aria-label="Show tasks as" className="rounded-md border border-line p-0.5">
      <ToggleGroupItem value="board" aria-label="Board" className={SWITCH}>
        <Columns3 aria-hidden className="size-3.5" />
        Board
      </ToggleGroupItem>
      <ToggleGroupItem value="list" aria-label="List" className={SWITCH}>
        <Rows3 aria-hidden className="size-3.5" />
        List
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

export function TaskBoard() {
  const route = useRoute();
  const project = route?.kind === 'project' || route?.kind === 'newTask' ? route.project : undefined;
  const [creating, setCreating] = useState(false);
  useEffect(() => setCreating(route?.kind === 'newTask' && Boolean(route.project)), [route]);
  const projects = useProjects();
  const now = useNow(30_000);
  const [view, setView] = useState<TasksView>('list');
  useEffect(() => {
    try {
      setView(readTasksView(localStorage.getItem(TASKS_VIEW_KEY)));
    } catch {
      /* storage blocked: stay on the board */
    }
  }, []);
  const pickView = (v: TasksView) => {
    setView(v);
    try {
      localStorage.setItem(TASKS_VIEW_KEY, v);
    } catch {
      /* storage blocked: the choice lasts for this visit */
    }
  };
  const { data, error } = useApi<TaskRow[]>(route ? (project ? `/api/projects/${encodeURIComponent(project)}/tasks` : '/api/tasks') : null, { project, runs: true });

  if (!route) return <State kind="loading" layout="list" />;
  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Loading tasks…" layout="list" />;

  const pipelineProjects = (projects ?? []).filter((p) => p.pipeline);
  const canCreate = project ? pipelineProjects.some((p) => p.id === project) : pipelineProjects.length > 0;
  const newHref = project ? `/p/${encodeURIComponent(project)}/tasks/new` : '/tasks/new';

  return (
    <div className={`mx-auto flex w-full flex-col gap-4 ${view === 'list' ? 'max-w-6xl' : ''}`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tasks</h1>
          <p className="text-sm text-dim">{project ? 'Each task runs the workflow from your request to a merged PR.' : 'Every project’s tasks, from request to merged PR.'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.length > 0 && <ViewSwitch view={view} onChange={pickView} />}
          {canCreate && (
            <Link
              href={newHref}
              onClick={(e) => {
                if (!project) return; // the all-projects list goes to /tasks/new
                e.preventDefault();
                history.pushState(null, '', newHref);
                setCreating(true);
              }}
              className="rounded-md bg-teal px-3 py-1.5 text-sm font-medium text-bg hover:opacity-90"
            >
              New task
            </Link>
          )}
        </div>
      </div>

      {data.length === 0 ? (
        <State kind="empty" text={canCreate ? 'No tasks yet. Write one with New task, or label a Linear issue or move a board card to Ready for Masna.' : 'No tasks yet. Turn the pipeline on for a project to start writing tasks.'} />
      ) : view === 'board' ? (
        <BoardView data={data} project={project} now={now} />
      ) : (
        <ListView data={data} project={project} now={now} />
      )}
      {project && (
        <Dialog
          open={creating}
          onOpenChange={(o) => {
            setCreating(o);
            if (!o) history.replaceState(null, '', `/p/${encodeURIComponent(project)}/tasks`);
          }}
        >
          <DialogContent className="sm:max-w-xl">
            <DialogTitle>New task in {project}</DialogTitle>
            <NewTaskForm fixedProject={project} onCancel={() => {
              setCreating(false);
              history.replaceState(null, '', `/p/${encodeURIComponent(project)}/tasks`);
            }} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
