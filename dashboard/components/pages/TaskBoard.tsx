'use client';

import Link from 'next/link';
import type { Task } from '@api/types.ts';
import { ago } from '../../lib/format';
import { safeHttp } from '../../lib/words';
import { useProjects } from '../LiveProvider';
import { State } from '../State';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';
import { useRoute } from '../useRoute';

type Col = { key: string; title: string; states: Task['state'][]; tone: string };

const COLUMNS: Col[] = [
  { key: 'planning', title: 'Planning', states: ['new', 'planning'], tone: 'border-l-teal' },
  { key: 'review', title: 'Plan review', states: ['plan_review'], tone: 'border-l-amber' },
  { key: 'building', title: 'Building', states: ['approved', 'building'], tone: 'border-l-teal' },
  { key: 'checking', title: 'Review', states: ['reviewing', 'fixing'], tone: 'border-l-teal' },
  { key: 'pr', title: 'PR open', states: ['pr_open'], tone: 'border-l-amber' },
  { key: 'done', title: 'Done', states: ['done'], tone: 'border-l-green' },
];
const EXTRA: Col[] = [
  { key: 'stuck', title: 'Stuck', states: ['stuck'], tone: 'border-l-coral' },
  { key: 'cancelled', title: 'Cancelled', states: ['cancelled'], tone: 'border-l-line' },
];

function TaskCard({ t, showProject, now, tone }: { t: Task; showProject: boolean; now: number; tone: string }) {
  const p = encodeURIComponent(t.project);
  const linear = safeHttp(t.linearUrl);
  return (
    <li className={`flex flex-col gap-1 rounded-md border border-l-2 border-line bg-bg p-2.5 text-sm ${tone}`}>
      <span className="flex items-center justify-between gap-2 font-mono text-xs text-dim">
        <span>
          Task #{t.id}
          {showProject && <> · {t.project}</>}
        </span>
        <span>{ago(t.updatedAt, now)}</span>
      </span>
      <Link href={`/p/${p}/tasks/${t.id}`} className="font-medium hover:underline">
        {t.title}
      </Link>
      {t.state === 'stuck' && t.stuckReason && <span className="text-xs text-coral">{t.stuckReason}</span>}
      <span className="text-xs text-dim">
        {t.linearKey ? (
          linear ? (
            <a href={linear} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              {t.linearKey}
            </a>
          ) : (
            t.linearKey
          )
        ) : (
          'From the dashboard'
        )}
        {t.prNumber ? (
          <>
            {' · '}
            <Link href={`/p/${p}/prs/${t.prNumber}`} className="underline underline-offset-2">
              PR #{t.prNumber}
            </Link>
          </>
        ) : null}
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
  const { data, error } = useApi<Task[]>(route ? (project ? `/api/projects/${encodeURIComponent(project)}/tasks` : '/api/tasks') : null, { project, runs: true });

  if (!route) return <State kind="loading" />;
  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Loading tasks…" />;

  const shown = new Set(show.split(',').filter(Boolean));
  const toggle = (k: string) => {
    const next = new Set(shown);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setShow([...next].join(','));
  };
  const cols = [...COLUMNS, ...EXTRA.filter((c) => shown.has(c.key))];
  const pipelineProjects = (projects ?? []).filter((p) => p.pipeline);
  const canCreate = project ? pipelineProjects.some((p) => p.id === project) : pipelineProjects.length > 0;
  const newHref = project ? `/p/${encodeURIComponent(project)}/tasks/new` : '/tasks/new';

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Tasks</h1>
          <p className="text-xs text-dim">{project ? `Work the factory carries from a request to a PR in ${project}.` : 'Every project’s tasks, from request to PR.'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {EXTRA.map((c) => {
            const n = data.filter((t) => c.states.includes(t.state)).length;
            return (
              <button
                key={c.key}
                type="button"
                aria-pressed={shown.has(c.key)}
                onClick={() => toggle(c.key)}
                className={`rounded-full border px-3 py-1 text-sm ${shown.has(c.key) ? 'border-teal bg-teal/10 text-ink' : 'border-line text-dim hover:text-ink'}`}
              >
                {c.title} <span className="font-mono text-xs">{n}</span>
              </button>
            );
          })}
          {canCreate && (
            <Link href={newHref} className="rounded-md bg-teal px-3 py-1.5 text-sm font-medium text-bg hover:opacity-90">
              New task
            </Link>
          )}
        </div>
      </div>

      {data.length === 0 ? (
        <State kind="empty" text={canCreate ? 'No tasks yet. Write one with New task, or label a Linear issue for the factory.' : 'No tasks yet. Turn the pipeline on for a project to start writing tasks.'} />
      ) : (
        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-[repeat(auto-fill,minmax(12rem,1fr))]">
          {cols.map((c) => {
            const items = data.filter((t) => c.states.includes(t.state)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            return (
              <section key={c.key} aria-labelledby={`col-${c.key}`} className="flex min-w-0 flex-col gap-2 rounded-lg border border-line bg-panel p-2.5">
                <h2 id={`col-${c.key}`} className="flex items-center justify-between px-0.5 text-xs font-semibold">
                  {c.title} <span className="font-mono text-dim">{items.length}</span>
                </h2>
                {items.length === 0 ? (
                  <p className="px-0.5 text-xs text-dim">None</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {items.map((t) => (
                      <TaskCard key={t.id} t={t} showProject={!project} now={now} tone={c.tone} />
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
