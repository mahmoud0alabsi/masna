'use client';

// The full record: every event, hash-chained, at /ledger for every project on this computer.
// History on a project's Insights page is the same record as plain lines, and links here.

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { LedgerView } from '@api/types.ts';
import { pillTab } from '../../lib/chip';
import { describeEvent } from '../../lib/events';
import { groupEvents, refsOf } from '../../lib/ledgerGroups';
import { ago } from '../../lib/format';
import { useProjects, useSession } from '../LiveProvider';
import { State } from '../State';
import { Select } from '../ui/select';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';
import { WHO_DOT } from './Activity';
import { KIND_LABEL } from './Queue';
import { BLOCK_TITLE } from './Spend';

const PANEL = 'overflow-hidden rounded-xl bg-sunk ring-1 ring-inset ring-line';
const HEAD = 'flex flex-wrap items-baseline justify-between gap-3 border-b border-line px-4 pt-3.5 pb-3';
/** A job's state in the queue, in words. */
const JOB_STATUS: Record<string, string> = { queued: 'Waiting', running: 'Running', failed: 'Gave up', done: 'Done' };
const FIELD = 'h-[30px] rounded-[7px] border border-line-2 bg-panel px-2.5 text-[13px]';
const pill = (on: boolean) => pillTab(on);
const GROUP_ROWS = 8;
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
    <label className="flex items-center gap-1.5 text-[13px] text-dim">
      {label}
      <input
        inputMode="numeric"
        pattern="[0-9]*"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
        placeholder="#"
        className={`mono w-20 text-ink ${FIELD}`}
      />
    </label>
  );
}

export function Ledger({ project: fixed = null }: { project?: string | null }) {
  // Inside a project's Insights the ledger shows only that project; /ledger shows every project.
  const [picked, setProject] = useQueryParam('project', '');
  const project = fixed ?? picked;
  const [taskQ, setTask] = useQueryParam('task', '');
  const [prQ, setPr] = useQueryParam('pr', '');
  const [view, setView] = useQueryParam('view', 'grouped');
  const task = digits(taskQ);
  const pr = digits(prQ);
  const projects = useProjects();
  const { session } = useSession();
  const me = session?.actor ?? null;
  const now = useNow(30_000);
  const qs = new URLSearchParams();
  if (project) qs.set('project', project);
  if (task) qs.set('task', task);
  else if (pr) qs.set('pr', pr);
  const { data, error } = useApi<LedgerView>(`/api/ledger${qs.size ? `?${qs}` : ''}`, { project: project || undefined, jobs: true });

  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Reading the ledger…" layout="table" />;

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
  const heading = f?.task !== undefined ? `Task #${data.taskNums[f.task] ?? f.task}, in order` : f?.pr !== undefined ? `PR #${f.pr} in ${data.project}, in order` : null;

  const grouped = view !== 'flat' && !heading;
  const Row = ({ e, showProject }: { e: (typeof data.events)[number]; showProject: boolean }) => {
    const { pr: prN, task: taskN } = refsOf(e);
    const d = describeEvent(e.type, e.payload, me);
    return (
      <li className="grid grid-cols-[2.5rem_4.5rem_0.5rem_minmax(0,1fr)] items-center gap-x-3 px-4 py-2 text-[13px] max-sm:grid-cols-[4.5rem_0.5rem_minmax(0,1fr)]">
        <span className="mono text-xs text-faint max-sm:hidden">{e.seq}</span>
        <span className="whitespace-nowrap text-xs text-dim" title={e.ts}>
          {ago(e.ts, now)}
        </span>
        <span title={d.name} className={`size-[7px] rounded-full ${d.good ? 'bg-ok' : WHO_DOT[d.who]}`}>
          <span className="sr-only">{d.name}</span>
        </span>
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-3">
          <span className="min-w-0 break-words">
            <span className="mr-2 text-dim">{d.name}</span>
            {d.text}
          </span>
          {showProject && e.project && (
            <Link href={projectHref(e.project)} className="text-xs text-dim hover:underline">
              {e.project}
            </Link>
          )}
          {!grouped && prN !== null && e.project && (
            <Link href={`${projectHref(e.project)}/prs/${prN}`} className={`mono text-xs ${LINK}`}>
              PR #{prN}
            </Link>
          )}
          {!grouped && taskN !== null && e.project && (
            <Link href={`${projectHref(e.project)}/tasks/${data.taskNums[taskN] ?? taskN}`} className={`mono text-xs ${LINK}`}>
              Task #{data.taskNums[taskN] ?? taskN}
            </Link>
          )}
        </span>
      </li>
    );
  };

  return (
    <div className={fixed ? 'flex flex-col gap-4' : 'mx-auto flex max-w-6xl flex-col gap-4'}>
      {fixed ? (
        <p className="text-[13px] text-dim">Every decision and action in {fixed}, hash-chained so an edit shows.</p>
      ) : (
        <div>
          <h1 className="font-display text-xl font-medium tracking-[-0.03em]">Ledger</h1>
          <p className="mt-1 text-[13px] text-dim">Every decision and action on this computer, hash-chained so an edit shows.</p>
        </div>
      )}

      <p
        role="status"
        className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] ${v.ok ? '' : 'rounded-lg bg-bad-bg px-4 py-3 text-bad'}`}
      >
        <span className={`size-1.5 rounded-full ${v.ok ? 'bg-ok' : 'bg-bad'}`} aria-hidden />
        {v.ok ? (
          <>
            <span className="font-medium">Record intact</span>
            <span className="text-dim">{v.events.toLocaleString('en-US')} events checked</span>
          </>
        ) : (
          <span className="font-semibold">Record broken at event {v.brokenAt ?? '?'}: an event was changed or removed after it was written.</span>
        )}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {!heading && (
          <>
            <button type="button" aria-pressed={grouped} onClick={() => setView('')} className={pill(grouped)}>
              Grouped by PR and task
            </button>
            <button type="button" aria-pressed={!grouped} onClick={() => setView('flat')} className={pill(!grouped)}>
              Flat list
            </button>
            <span className="mx-1 h-5 w-px bg-line-2" aria-hidden />
          </>
        )}
        {!fixed && (
          <Select label="Project" value={project} onChange={setProject} options={[{ value: '', label: 'All projects' }, ...(projects ?? []).map((p) => ({ value: p.id, label: p.id }))]} />
        )}
        <NumberFilter label="PR" value={pr} onSet={(x) => (setTask(''), setPr(x))} />
        <NumberFilter label="Task" value={task} onSet={(x) => (setPr(''), setTask(x))} />
        {(task || pr) && (
          <button type="button" onClick={clear} className={pill(false)}>
            Show the whole ledger
          </button>
        )}
      </div>

      {data.filterError && <p className="text-sm text-bad">{data.filterError}</p>}

      {data.events.length === 0 ? (
        <p className={`${PANEL} px-5 py-8 text-center text-[13px] text-dim`}>{heading ? 'No events for this story.' : 'No events yet.'}</p>
      ) : grouped ? (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {groupEvents(data.events, data.taskNums).map((g) => (
            <section key={g.key} aria-label={g.title} className={PANEL}>
              <div className={HEAD}>
                <h2 className={`min-w-0 truncate ${BLOCK_TITLE}`}>
                  {g.n !== null && g.events[0].project ? (
                    <Link href={`${projectHref(g.events[0].project)}/${g.kind === 'pr' ? 'prs' : 'tasks'}/${g.n}`} className="sf-tap hover:underline">
                      {g.title}
                    </Link>
                  ) : (
                    g.title
                  )}
                </h2>
                <span className="text-xs text-dim">
                  {g.events.length} event{g.events.length === 1 ? '' : 's'}
                </span>
              </div>
              <ul className="divide-y divide-line">
                {g.events.slice(0, GROUP_ROWS).map((e) => (
                  <Row key={e.seq} e={e} showProject={!project} />
                ))}
              </ul>
              {g.events.length > GROUP_ROWS && (g.kind === 'pr' || g.kind === 'task') && g.n !== null && (
                <button type="button" onClick={() => story(g.kind as 'pr' | 'task', g.n!, g.events[0].project)} className="w-full border-t border-line px-4 py-2 text-left text-[13px] text-dim hover:text-ink">
                  Show all {g.events.length}, oldest first
                </button>
              )}
              {g.events.length > GROUP_ROWS && !(g.kind === 'pr' || g.kind === 'task') && (
                <button type="button" onClick={() => setView('flat')} className="w-full border-t border-line px-4 py-2 text-left text-[13px] text-dim hover:text-ink">
                  {g.events.length - GROUP_ROWS} more in the flat list
                </button>
              )}
            </section>
          ))}
        </div>
      ) : (
        <section aria-labelledby="ev-h" className={PANEL}>
          <div className={HEAD}>
            <h2 id="ev-h" className={BLOCK_TITLE}>
              {heading ?? 'Events'}
            </h2>
            <span className="text-xs text-dim">{heading ? `${data.events.length} events, oldest first` : `newest ${data.events.length}`}</span>
          </div>
          <ul className="divide-y divide-line">
            {data.events.map((e) => (
              <Row key={e.seq} e={e} showProject={!project} />
            ))}
          </ul>
        </section>
      )}

      <details className={`${PANEL} px-4 py-3`}>
        <summary className={`cursor-pointer ${BLOCK_TITLE}`}>Jobs{project ? ` for ${project}` : ''}</summary>
        <div className="mt-3 flex flex-col gap-2">
        <p className="flex flex-wrap gap-3 text-xs">
          {['queued', 'running', 'failed', 'done'].map((k) => (
            <span key={k} className={k === 'failed' && data.jobCounts[k] ? 'text-bad' : k === 'running' && data.jobCounts[k] ? 'text-masna' : 'text-dim'}>
              <span className="mono">{data.jobCounts[k] ?? 0}</span> {JOB_STATUS[k].toLowerCase()}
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
                      {KIND_LABEL[j.kind] ?? 'Job'}
                      <span className="mono">{j.kind === 'gate' || j.kind === 'outcome' || j.kind === 'revert' ? ` #${j.prNumber}` : j.kind === 'task' || j.kind === 'learn' ? ` task #${data.taskNums[j.prNumber] ?? j.prNumber}` : ''}</span>
                    </td>
                    <td className="py-1.5 pr-3 text-xs text-dim">{j.reason}</td>
                    <td className={`py-1.5 pr-3 text-xs ${j.status === 'failed' ? 'text-bad' : j.status === 'running' ? 'text-masna' : 'text-dim'}`}>{JOB_STATUS[j.status] ?? 'Waiting'}</td>
                    <td className="mono py-1.5 pr-3 text-xs">{j.attempts}</td>
                    <td className="py-1.5 text-xs text-bad">{j.lastError ? shortError(j.lastError) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        </div>
      </details>

      {!fixed && activity.length > 0 && (
        <details className={`${PANEL} px-4 py-3`}>
          <summary className={`cursor-pointer ${BLOCK_TITLE}`}>Activity</summary>
          <ul className="flex flex-col gap-1 text-sm">
            {activity.slice(0, 50).map((a, i) => (
              <li key={`${a.ts}-${i}`} className="flex gap-3">
                <span className="mono w-20 shrink-0 text-xs text-dim">{ago(a.ts, now)}</span>
                <span>
                  {a.pr ? (
                    <Link href={`${projectHref(a.project)}/prs/${a.pr}`} className={`mono text-xs ${LINK}`}>
                      {a.project} #{a.pr}
                    </Link>
                  ) : (
                    <span className="mono text-xs">{a.project}</span>
                  )}{' '}
                  {a.message}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
