'use client';

import Link from 'next/link';
import type { LedgerView } from '@api/types.ts';
import { ago } from '../../lib/format';
import { useProjects } from '../LiveProvider';
import { State } from '../State';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';

const CARD = 'flex flex-col gap-2 rounded-lg border border-line bg-panel p-4';
const H2 = 'text-sm font-semibold';
const shortError = (m: string) => m.replace(/:\s*\{[\s\S]*$/, '').slice(0, 200);

export function Ledger() {
  const [project, setProject] = useQueryParam('project', '');
  const projects = useProjects();
  const now = useNow(30_000);
  const { data, error } = useApi<LedgerView>(`/api/ledger${project ? `?project=${encodeURIComponent(project)}` : ''}`, { project: project || undefined, jobs: true });

  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Reading the ledger…" />;

  const v = data.verify;
  const jobs = project ? data.jobs.filter((j) => j.project === project) : data.jobs;
  const activity = project ? data.activity.filter((a) => a.project === project) : data.activity;
  const projectHref = (p: string) => `/p/${encodeURIComponent(p)}`;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Ledger</h1>
          <p className="text-xs text-dim">Every decision and action, hash-chained so an edit shows.</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          Project
          <select value={project} onChange={(e) => setProject(e.target.value)} className="rounded-md border border-line bg-bg px-2 py-1.5 text-sm">
            <option value="">All projects</option>
            {(projects ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.id}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p role="status" className={`rounded-lg border px-3 py-2 text-sm font-medium ${v.ok ? 'border-green/40 bg-green/10 text-green' : 'border-coral/40 bg-coral/10 text-coral'}`}>
        {v.ok ? `Ledger intact · ${v.events.toLocaleString('en-US')} events` : `Chain broken at event ${v.brokenAt ?? '?'}: an event was changed or removed after it was written.`}
      </p>

      <section aria-labelledby="ev-h" className={CARD}>
        <h2 id="ev-h" className={H2}>
          Events <span className="font-mono text-xs font-normal text-dim">newest {data.events.length}</span>
        </h2>
        {data.events.length === 0 ? (
          <p className="text-sm text-dim">No events yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs text-dim">
                <tr>
                  <th scope="col" className="py-1 font-medium">#</th>
                  <th scope="col" className="py-1 font-medium">When</th>
                  <th scope="col" className="py-1 font-medium">Project</th>
                  <th scope="col" className="py-1 font-medium">Type</th>
                  <th scope="col" className="py-1 font-medium">About</th>
                </tr>
              </thead>
              <tbody>
                {data.events.map((e) => {
                  const pl = (e.payload ?? {}) as Record<string, unknown>;
                  const pr = typeof pl.pr === 'number' ? pl.pr : typeof pl.prNumber === 'number' ? pl.prNumber : null;
                  const task = typeof pl.task === 'number' ? pl.task : null;
                  return (
                    <tr key={e.seq} className="border-t border-line">
                      <td className="py-1.5 pr-3 font-mono text-xs text-dim">{e.seq}</td>
                      <td className="py-1.5 pr-3 text-xs text-dim" title={e.ts}>
                        {ago(e.ts, now)}
                      </td>
                      <td className="py-1.5 pr-3 text-xs">{e.project ? <Link href={projectHref(e.project)} className="hover:underline">{e.project}</Link> : '—'}</td>
                      <td className="py-1.5 pr-3 font-mono text-xs">{e.type}</td>
                      <td className="py-1.5 text-xs">
                        {pr !== null && e.project && (
                          <Link href={`${projectHref(e.project)}/prs/${pr}`} className="mr-2 underline underline-offset-2">
                            PR #{pr}
                          </Link>
                        )}
                        {task !== null && e.project && (
                          <Link href={`${projectHref(e.project)}/tasks/${task}`} className="underline underline-offset-2">
                            Task #{task}
                          </Link>
                        )}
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
            <span key={k} className={k === 'failed' && data.jobCounts[k] ? 'text-coral' : 'text-dim'}>
              {data.jobCounts[k] ?? 0} {k}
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
                      {j.kind === 'gate' || j.kind === 'outcome' || j.kind === 'revert' ? ` #${j.prNumber}` : j.kind === 'task' ? ` task #${j.prNumber}` : ''}
                    </td>
                    <td className="py-1.5 pr-3 text-xs text-dim">{j.reason}</td>
                    <td className={`py-1.5 pr-3 text-xs ${j.status === 'failed' ? 'text-coral' : j.status === 'running' ? 'text-teal' : 'text-dim'}`}>{j.status}</td>
                    <td className="py-1.5 pr-3 font-mono text-xs">{j.attempts}</td>
                    <td className="py-1.5 text-xs text-coral">{j.lastError ? shortError(j.lastError) : ''}</td>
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
                <span className="w-20 shrink-0 text-xs text-dim">{ago(a.ts, now)}</span>
                <span>
                  <Link href={`${projectHref(a.project)}/prs/${a.pr}`} className="font-mono text-xs underline underline-offset-2">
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
