'use client';

import Link from 'next/link';
import type { TaskRow } from '@api/types.ts';
import { ago, durationText, usd } from '../../lib/format';
import { matchesFilter, stagesFor, stageTone, taskOutcome, type TaskFilter } from '../../lib/pipeline';
import type { Tone } from '../../lib/projects';
import { safeHttp } from '../../lib/words';
import { useProjects } from '../LiveProvider';
import { PipelineBar } from '../PipelineBar';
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
const DOT: Record<Tone, string> = { done: 'bg-st-done', working: 'bg-st-working', needs: 'bg-st-needs', stuck: 'bg-st-stuck', idle: 'bg-st-idle' };
const FINISHED = new Set(['done', 'cancelled']);
const INNER = 'relative z-10 underline underline-offset-2 hover:text-ink';

function Row({ t, showProject, now }: { t: TaskRow; showProject: boolean; now: number }) {
  const p = encodeURIComponent(t.project);
  const linear = safeHttp(t.linearUrl);
  const stages = stagesFor(t);
  const at = stages.find((s) => s.state === 'now' || s.state === 'needs' || s.state === 'stuck');
  const tone: Tone = at ? stageTone(at.state) : t.state === 'done' ? 'done' : 'idle';
  const took = FINISHED.has(t.state) ? t.elapsedMs : now - Date.parse(t.createdAt);
  return (
    <li className="relative grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 border-b border-line px-4 py-3 last:border-b-0 hover:bg-raise/50 md:grid-cols-[auto_minmax(0,1fr)_auto_11rem_7rem]">
      <span aria-hidden className={`size-2 rounded-full ${DOT[tone]} ${tone === 'working' ? 'sf-pulse' : ''}`} />
      <div className="flex min-w-0 flex-col">
        <Link
          href={`/p/${p}/tasks/${t.id}`}
          className="truncate text-sm font-medium text-ink after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-st-working"
        >
          <span className="mono text-dim">#{t.id}</span> {t.title}
        </Link>
        <span className="flex flex-wrap gap-x-2 text-xs text-dim">
          {showProject && <span>{t.project}</span>}
          {t.linearKey &&
            (linear ? (
              <a href={linear} target="_blank" rel="noreferrer" className={`mono ${INNER}`}>
                {t.linearKey}
              </a>
            ) : (
              <span className="mono">{t.linearKey}</span>
            ))}
          {t.prNumber ? (
            <Link href={`/p/${p}/prs/${t.prNumber}`} className={`mono ${INNER}`}>
              PR #{t.prNumber}
            </Link>
          ) : null}
          <span>updated {ago(t.updatedAt, now)}</span>
        </span>
      </div>
      <span className="col-start-2 flex min-w-0 items-center gap-3 md:contents">
        <span className="relative z-10">
          <PipelineBar stages={stages} size="mini" />
        </span>
        <span className={`truncate text-sm ${t.state === 'stuck' ? 'text-st-stuck' : 'text-ink'}`} title={taskOutcome(t)}>
          {taskOutcome(t)}
        </span>
      </span>
      <span className="mono col-start-2 flex gap-3 text-xs text-dim md:col-start-auto md:flex-col md:gap-0 md:text-right">
        <span>{durationText(took)}</span>
        <span title={t.costUsd === undefined ? 'No priced agent runs' : undefined}>{usd(t.costUsd)}</span>
      </span>
    </li>
  );
}

export function TaskBoard() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : undefined;
  const projects = useProjects();
  const now = useNow(30_000);
  const [show, setShow] = useQueryParam('show', '');
  const { data, error } = useApi<TaskRow[]>(route ? (project ? `/api/projects/${encodeURIComponent(project)}/tasks` : '/api/tasks') : null, { project, runs: true });

  if (!route) return <State kind="loading" />;
  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Loading tasks…" />;

  const filter: TaskFilter = FILTERS.some((f) => f.key === show) ? (show as TaskFilter) : 'default';
  const rows = data.filter((t) => matchesFilter(t, filter, now)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const hidden = filter === 'default' ? data.length - rows.length : 0;
  const pipelineProjects = (projects ?? []).filter((p) => p.pipeline);
  const canCreate = project ? pipelineProjects.some((p) => p.id === project) : pipelineProjects.length > 0;
  const newHref = project ? `/p/${encodeURIComponent(project)}/tasks/new` : '/tasks/new';

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Tasks</h1>
          <p className="text-xs text-dim">{project ? `Work the factory carries from a request to a merged PR in ${project}.` : 'Every project’s tasks, from request to merged PR.'}</p>
        </div>
        {canCreate && (
          <Link href={newHref} className="rounded-md bg-teal px-3 py-1.5 text-sm font-medium text-bg hover:opacity-90">
            New task
          </Link>
        )}
      </div>

      {data.length === 0 ? (
        <State kind="empty" text={canCreate ? 'No tasks yet. Write one with New task, or label a Linear issue for the factory.' : 'No tasks yet. Turn the pipeline on for a project to start writing tasks.'} />
      ) : (
        <>
          <ToggleGroup
            type="single"
            value={filter === 'default' ? '' : filter}
            onValueChange={(v) => setShow(v)}
            aria-label="Show tasks"
            className="flex flex-wrap justify-start gap-1"
          >
            {FILTERS.map((f) => (
              <ToggleGroupItem
                key={f.key}
                value={f.key}
                className="h-7 rounded-full border border-line px-3 text-sm text-dim hover:bg-transparent hover:text-ink data-[state=on]:border-st-working data-[state=on]:bg-st-working/10 data-[state=on]:text-ink"
              >
                {f.label} <span className="mono text-xs">{data.filter((t) => matchesFilter(t, f.key, now)).length}</span>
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
            <ul aria-label="Tasks" className="overflow-hidden rounded-lg border border-line bg-panel">
              {rows.map((t) => (
                <Row key={t.id} t={t} showProject={!project} now={now} />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
