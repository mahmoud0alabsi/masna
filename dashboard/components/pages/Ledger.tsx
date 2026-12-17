'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { LedgerView } from '@api/types.ts';
import { eventLabel } from '../../lib/events';
import { ago } from '../../lib/format';
import { useProjects } from '../LiveProvider';
import { State } from '../State';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';
import { useRoute } from '../useRoute';

const CARD = 'flex flex-col gap-2 rounded-lg border border-line bg-panel p-4';
const H2 = 'text-sm font-semibold';
const FIELD = 'rounded-md border border-line bg-bg px-2 py-1.5 text-sm';
const LINK = 'underline underline-offset-2 hover:text-ink';
const shortError = (m: string) => m.replace(/:\s*\{[\s\S]*$/, '').slice(0, 200);
const digits = (v: string) => (/^\d+$/.test(v) ? v : '');

/** A number box that sets its query value on Enter or when it loses focus. */
function NumberFilter({ label, value, onSet }: { label: string; value: string; onSet(v: string): void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const v = digits(draft.trim());
    if (v !== value) onSet(v);
    if (!v) setDraft('');
  };
  return (
    <label className="flex items-center gap-2 text-sm">
      {label}
      <input
        inputMode="numeric"
        pattern="[0-9]*"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
        placeholder="#"
        className={`mono w-20 ${FIELD}`}
      />
    </label>
  );
}

export function Ledger() {
  const route = useRoute();
  // Inside a project the ledger shows only that project; /ledger keeps the old all-projects view.
  const fixed = route?.kind === 'project' ? route.project : null;
  const [picked, setProject] = useQueryParam('project', '');
  const project = fixed ?? picked;
  const [taskQ, setTask] = useQueryParam('task', '');
  const [prQ, setPr] = useQueryParam('pr', '');
  const task = digits(taskQ);
  const pr = digits(prQ);
  const projects = useProjects();
  const now = useNow(30_000);
  const qs = new URLSearchParams();
  if (project) qs.set('project', project);
  if (task) qs.set('task', task);
  else if (pr) qs.set('pr', pr);
  const { data, error } = useApi<LedgerView>(`/api/ledger${qs.size ? `?${qs}` : ''}`, { project: project || undefined, jobs: true });

  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Reading the ledger…" />;

  const v = data.verify;
  const jobs = project ? data.jobs.filter((j) => j.project === project) : data.jobs;
  const activity = project ? data.activity.filter((a) => a.project === project) : data.activity;
  const projectHref = (p: string) => `/p/${encodeURIComponent(p)}`;
  const f = data.filter;
  const story = (kind: 'task' | 'pr', n: number, p: string | null) => {
    if (p && p !== project) setProject(p);
    if (kind === 'task') {
      setPr('');
      setTask(String(n));
    } else {
      setTask('');
      setPr(String(n));
    }
  };
  const clear = () => {
    setTask('');
    setPr('');
  };
  const heading = f?.task !== undefined ? `Task #${f.task}, in order` : f?.pr !== undefined ? `PR #${f.pr} in ${data.project}, in order` : null;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Ledger</h1>
          <p className="text-xs text-dim">Every decision and action, hash-chained so an edit shows.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {!fixed && (
          <label className="flex items-center gap-2 text-sm">
            Project
            <select value={project} onChange={(e) => setProject(e.target.value)} className={FIELD}>
              <option value="">All projects</option>
              {(projects ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id}
                </option>
              ))}
            </select>
          </label>
          )}
          <NumberFilter label="Task" value={task} onSet={(x) => (setPr(''), setTask(x))} />
          <NumberFilter label="PR" value={pr} onSet={(x) => (setTask(''), setPr(x))} />
          {(task || pr) && (
            <button type="button" onClick={clear} className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise">
              Show the whole ledger
            </button>
          )}
        </div>
      </div>

      <p role="status" className={`rounded-lg border px-3 py-2 text-sm font-medium ${v.ok ? 'border-st-done/40 bg-st-done/10 text-st-done' : 'border-st-stuck/40 bg-st-stuck/10 text-st-stuck'}`}>
        {v.ok ? (
          <>
            Ledger intact · <span className="mono">{v.events.toLocaleString('en-US')}</span> events
          </>
        ) : (
          `Chain broken at event ${v.brokenAt ?? '?'}: an event was changed or removed after it was written.`
        )}
      </p>

      {data.filterError && <p className="text-sm text-st-stuck">{data.filterError}</p>}

      <section aria-labelledby="ev-h" className={CARD}>
        <h2 id="ev-h" className={H2}>
          {heading ?? 'Events'}{' '}
          <span className="mono text-xs font-normal text-dim">{heading ? `${data.events.length} events, oldest first` : `newest ${data.events.length}`}</span>
        </h2>
        {data.events.length === 0 ? (
          <p className="text-sm text-dim">{heading ? 'No events for this story.' : 'No events yet.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-sm">
              <thead className="text-left text-xs text-dim">
                <tr>
                  <th scope="col" className="py-1 font-medium">#</th>
                  <th scope="col" className="py-1 font-medium">When</th>
                  <th scope="col" className="py-1 font-medium">Project</th>
                  <th scope="col" className="py-1 font-medium">What</th>
                  <th scope="col" className="py-1 font-medium">About</th>
                </tr>
              </thead>
              <tbody>
                {data.events.map((e) => {
                  const pl = (e.payload ?? {}) as Record<string, unknown>;
                  const prN = typeof pl.pr === 'number' ? pl.pr : typeof pl.prNumber === 'number' ? pl.prNumber : null;
                  const taskN = typeof pl.task === 'number' ? pl.task : null;
                  return (
                    <tr key={e.seq} className="border-t border-line">
                      <td className="mono py-1.5 pr-3 text-xs text-dim">{e.seq}</td>
                      <td className="mono py-1.5 pr-3 text-xs text-dim" title={e.ts}>
                        {ago(e.ts, now)}
                      </td>
                      <td className="py-1.5 pr-3 text-xs">
                        {e.project ? (
                          <Link href={projectHref(e.project)} className="hover:underline">
                            {e.project}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-1.5 pr-3 text-xs">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span title={e.type} tabIndex={0} className="cursor-default">
                              {eventLabel(e.type)}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>
                            <span className="mono">{e.type}</span>
                          </TooltipContent>
                        </Tooltip>
                      </td>
                      <td className="py-1.5 text-xs">
                        <span className="flex flex-wrap gap-x-3">
                          {prN !== null && e.project && (
                            <span>
                              <Link href={`${projectHref(e.project)}/prs/${prN}`} className={`mono ${LINK}`}>
                                PR #{prN}
                              </Link>
                              {f?.pr !== prN && (
                                <button type="button" onClick={() => story('pr', prN, e.project)} className="ml-1 text-dim hover:text-ink">
                                  (story)
                                </button>
                              )}
                            </span>
                          )}
                          {taskN !== null && e.project && (
                            <span>
                              <Link href={`${projectHref(e.project)}/tasks/${taskN}`} className={`mono ${LINK}`}>
                                Task #{taskN}
                              </Link>
                              {f?.task !== taskN && (
                                <button type="button" onClick={() => story('task', taskN, e.project)} className="ml-1 text-dim hover:text-ink">
                                  (story)
                                </button>
                              )}
                            </span>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="jobs-h" className={CARD}>
        <h2 id="jobs-h" className={H2}>
          Job queue
        </h2>
        <p className="flex flex-wrap gap-3 text-xs">
          {['queued', 'running', 'failed', 'done'].map((k) => (
            <span key={k} className={k === 'failed' && data.jobCounts[k] ? 'text-st-stuck' : k === 'running' && data.jobCounts[k] ? 'text-st-working' : 'text-dim'}>
              <span className="mono">{data.jobCounts[k] ?? 0}</span> {k}
            </span>
          ))}
        </p>
        {jobs.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs text-dim">
                <tr>
                  <th scope="col" className="py-1 font-medium">Project</th>
                  <th scope="col" className="py-1 font-medium">Job</th>
                  <th scope="col" className="py-1 font-medium">Why</th>
                  <th scope="col" className="py-1 font-medium">Status</th>
                  <th scope="col" className="py-1 font-medium">Tries</th>
                  <th scope="col" className="py-1 font-medium">Last error</th>
                </tr>
              </thead>
              <tbody>
                {jobs.slice(0, 25).map((j) => (
                  <tr key={j.id} className="border-t border-line align-top">
                    <td className="py-1.5 pr-3 text-xs">{j.project}</td>
                    <td className="py-1.5 pr-3 text-xs">
                      {j.kind}
                      <span className="mono">{j.kind === 'gate' || j.kind === 'outcome' || j.kind === 'revert' ? ` #${j.prNumber}` : j.kind === 'task' ? ` task #${j.prNumber}` : ''}</span>
                    </td>
                    <td className="py-1.5 pr-3 text-xs text-dim">{j.reason}</td>
                    <td className={`py-1.5 pr-3 text-xs ${j.status === 'failed' ? 'text-st-stuck' : j.status === 'running' ? 'text-st-working' : 'text-dim'}`}>{j.status}</td>
                    <td className="mono py-1.5 pr-3 text-xs">{j.attempts}</td>
                    <td className="py-1.5 text-xs text-st-stuck">{j.lastError ? shortError(j.lastError) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {activity.length > 0 && (
        <section aria-labelledby="act-h" className={CARD}>
          <h2 id="act-h" className={H2}>
            Activity
          </h2>
          <ul className="flex flex-col gap-1 text-sm">
            {activity.slice(0, 50).map((a, i) => (
              <li key={`${a.ts}-${i}`} className="flex gap-3">
                <span className="mono w-20 shrink-0 text-xs text-dim">{ago(a.ts, now)}</span>
                <span>
                  <Link href={`${projectHref(a.project)}/prs/${a.pr}`} className={`mono text-xs ${LINK}`}>
                    {a.project} #{a.pr}
                  </Link>{' '}
                  {a.message}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
