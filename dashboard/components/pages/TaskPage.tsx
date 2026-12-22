'use client';

import { RightPanel } from '../RightPanel';
import Link from 'next/link';
import { useEffect } from 'react';
import { setCrumbTitle } from '../shellEvents';
import type { TaskDetail } from '@api/types.ts';
import { ago, durationText, usd } from '../../lib/format';
import { stagesFor, stageTimes, stageTone, taskOutcome } from '../../lib/pipeline';
import { safeHttp } from '../../lib/words';
import { defaultTaskTab, TASK_TABS, type TaskTab } from '../../lib/tasks';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { useQueryParam } from '../useQuery';
import { Markdown } from '../Markdown';
import { State } from '../State';
import { StatusLight } from '../StatusLight';
import { NextForYou, SidePanel } from '../task/SidePanel';
import { RunGraph } from '../task/RunGraph';
import { TaskList } from '../task/TaskList';
import { isAgentRun, WatchPanel } from '../task/WatchPanel';
import { useRunFeed } from '../task/useRunFeed';
import { doing } from '../../lib/watch';
import { Activity, Eye } from 'lucide-react';
import { WorkflowDots } from '../WorkflowDots';
import { Timeline } from '../task/Timeline';
import { TaskActions } from '../TaskActions';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';

type Proof = NonNullable<TaskDetail['proof']>;
type Row = NonNullable<Proof['checklist']>[number];

const CARD = 'flex flex-col gap-2 rounded-lg border border-line bg-panel p-4';
const H2 = 'text-sm font-semibold';
const ROLE: Record<string, string> = { plan: 'Plan', build: 'Build', test: 'Test', review: 'Review', fix: 'Fix', install: 'Install' };
const STEP: Record<Row['status'], [string, string]> = {
  done: ['text-st-done', 'Done'],
  changed: ['text-st-needs', 'Changed on purpose'],
  partial: ['text-st-needs', 'Partly done'],
  not_done: ['text-st-stuck', 'Not done'],
  missing: ['text-st-stuck', 'Not mentioned by the reviewer'],
  unverified: ['text-st-needs', 'Claimed done, not verified'],
};
function duration(startedAt: string, endedAt: string | null, now: number): string {
  const ms = (endedAt ? Date.parse(endedAt) : now) - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

const Unverified = ({ check }: { check: { ok: boolean; reason?: string } }) => (check.ok ? null : <span className="text-st-stuck"> not verified: {check.reason}</span>);

function ProofSection({ taskId, p }: { taskId: number; p: Proof }) {
  const r = p.receipt;
  const s = p.screenshots;
  return (
    <section aria-labelledby="proof-h" className={CARD}>
      <h2 id="proof-h" className={H2}>
        Proof of work{' '}
        {p.commit ? <span className="code text-xs font-normal text-dim">for commit {p.commit.slice(0, 7)}</span> : <span className="text-xs font-normal text-st-stuck">the tests did not run on the pushed commit</span>}
      </h2>
      {!r || !r.command ? (
        <p className="text-sm text-dim">No test_command in the policy, so no tests ran.</p>
      ) : (
        <div className="flex flex-col gap-1 text-sm">
          <p>
            <strong className={r.ok ? 'text-st-done' : 'text-st-stuck'}>{r.ok ? 'Tests passed' : 'Tests failed'}</strong>:{' '}
            {r.counts ? `${r.counts.passed} passed, ${r.counts.failed} failed${r.counts.skipped ? `, ${r.counts.skipped} skipped` : ''}` : 'counts not recognised'}{' '}
            <span className="text-xs text-dim">
              (<code className="code">{r.command}</code>, {Math.round(r.seconds)}s, exit {r.exitCode})
            </span>
          </p>
          {r.changedTests.names.length > 0 && <p className="text-xs text-dim">New or changed tests: {r.changedTests.names.map((n) => `“${n}”`).join(', ')}</p>}
          {r.changedByTests.length > 0 && <p className="text-xs text-st-stuck">The test run changed: {r.changedByTests.join(', ')}</p>}
        </div>
      )}
      <h3 className="mt-2 text-xs font-semibold">Plan checklist</h3>
      {!p.hasSteps ? (
        <p className="text-sm text-dim">This task’s plan has no step list.</p>
      ) : !p.checklist ? (
        <p className="text-sm text-st-stuck">Checklist missing: the reviewer did not give a usable checklist.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-left text-xs text-dim">
              <tr>
                <th scope="col" className="py-1 font-medium">Step</th>
                <th scope="col" className="py-1 font-medium">Status</th>
                <th scope="col" className="py-1 font-medium">Where</th>
                <th scope="col" className="py-1 font-medium">Shown by</th>
              </tr>
            </thead>
            <tbody>
              {p.checklist.map((c) => (
                <tr key={c.step} className="border-t border-line align-top">
                  <td className="py-1.5 pr-3">
                    {c.step}. {c.text}
                    {c.reason && <span className="block text-xs text-dim">{c.reason}</span>}
                  </td>
                  <td className={`whitespace-nowrap py-1.5 pr-3 text-xs ${STEP[c.status][0]}`}>{STEP[c.status][1]}</td>
                  <td className="py-1.5 pr-3 mono text-xs">
                    {c.where.length
                      ? c.where.map((w, i) => (
                          <span key={i} className="block">
                            {w.file}:{w.lines[0]}-{w.lines[1]}
                            <Unverified check={w.check} />
                          </span>
                        ))
                      : '—'}
                  </td>
                  <td className="py-1.5 text-xs">
                    {c.tests.length
                      ? c.tests.map((t, i) => (
                          <span key={i} className="block">
                            “{t.name}”
                            <Unverified check={t.check} />
                          </span>
                        ))
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {p.deviations.length > 0 && (
        <>
          <h3 className="mt-2 text-xs font-semibold">Changed from the plan on purpose</h3>
          <ul className="list-disc pl-4 text-sm">
            {p.deviations.map((d) => (
              <li key={d.step}>
                Step {d.step}: {d.reason}
              </li>
            ))}
          </ul>
        </>
      )}
      {s && (
        <>
          <h3 className="mt-2 text-xs font-semibold">{'shots' in s && !s.problems ? 'Screenshots' : 'Visual check'}</h3>
          {'shots' in s && s.problems && (
            <div className="flex flex-col gap-1 text-sm">
              {s.problems.length ? (
                <ul className="list-disc pl-4 text-st-stuck">
                  {s.problems.map((x) => (
                    <li key={`${x.view} ${x.text}`}>
                      <code className="code">{x.view}</code>: {x.text}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-st-done">
                  Nothing new is cut off or sticks out on {s.checked} screen{s.checked === 1 ? '' : 's'}, at phone and desktop width.
                </p>
              )}
              {s.notes?.map((n) => (
                <p key={n} className="text-xs text-dim">{n}</p>
              ))}
            </div>
          )}
          {'error' in s ? (
            <p className="text-sm text-st-stuck">The visual check did not run: {s.error}</p>
          ) : (
            <div className="flex flex-wrap gap-3">
              {s.shots.map((x) => {
                const file = x.path.split('/').pop() ?? '';
                return (
                  <figure key={x.path} className="flex flex-col gap-1">
                    <img
                      src={`/api/tasks/${taskId}/proof/${encodeURIComponent(file)}`}
                      alt={`${x.side} ${x.page} at ${x.width}px`}
                      loading="lazy"
                      width={x.width > 600 ? 320 : 160}
                      className="rounded border border-line"
                    />
                    <figcaption className="text-xs text-dim">
                      {x.side} <code className="code">{x.page}</code> {x.width}px
                    </figcaption>
                  </figure>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function PlanSection({ t }: { t: TaskDetail['task'] }) {
  if (!t.plan)
    return (
      <p className="text-sm text-dim">{t.state === 'planning' || t.state === 'new' ? 'Writing the plan. This page updates on its own.' : 'This task has no plan.'}</p>
    );
  const stale = t.planBodyHash && t.planBodyHash !== t.bodyHash;
  return (
    <section id="plan" aria-labelledby="plan-h" className={`${CARD} scroll-mt-20`}>
      <h2 id="plan-h" className={H2}>
        Plan
      </h2>
      {t.approvedBy && (
        <p className="text-xs text-dim">
          Plan approved by {t.approvedBy} on the {t.approvedVia ?? ''}
          {t.approvedVia === 'linear' ? ' issue' : ''}.
        </p>
      )}
      {stale && <p className="text-xs text-st-needs">The request changed after this plan was written. The factory writes a new plan before building.</p>}
      {t.planFiles.length > 0 && (
        <p className="text-xs text-dim">
          Files it expects to touch: <span className="code">{t.planFiles.join(', ')}</span>
        </p>
      )}
      <div className="mt-1 border-t border-line pt-3">
        <Markdown text={t.plan} />
      </div>
    </section>
  );
}

function Runs({ d, now }: { d: TaskDetail; now: number }) {
  return (
    <section aria-labelledby="runs-h" className={CARD}>
      <h2 id="runs-h" className={H2}>
        Agent runs <span className="mono text-xs font-normal text-dim">{d.runs.length}</span>
      </h2>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="text-left text-xs text-dim">
            <tr>
              <th scope="col" className="py-1 font-medium">Step</th>
              <th scope="col" className="py-1 font-medium">Ran with</th>
              <th scope="col" className="py-1 font-medium">Started</th>
              <th scope="col" className="py-1 font-medium">Took</th>
              <th scope="col" className="py-1 font-medium">Result</th>
              <th scope="col" className="py-1 text-right font-medium">Cost</th>
            </tr>
          </thead>
          <tbody>
            {d.runs.map((r) => (
              <tr key={r.id} className="border-t border-line align-top">
                <td className="py-1.5">{ROLE[r.role] ?? r.role}</td>
                <td className="py-1.5 text-xs text-dim">{r.runner}</td>
                <td className="py-1.5 text-xs text-dim">{ago(r.startedAt, now)}</td>
                <td className="mono py-1.5 text-xs">{duration(r.startedAt, r.endedAt, now)}</td>
                <td className="py-1.5 text-xs">
                  {!r.endedAt ? (
                    <span className="text-st-working">Running</span>
                  ) : r.ok ? (
                    <span className="text-st-done">OK</span>
                  ) : (
                    <>
                      <span className="text-st-stuck">Failed</span> <span className="text-dim">{r.summary.slice(0, 140)}</span>
                    </>
                  )}
                </td>
                <td className="mono py-1.5 text-right text-xs">{r.usage?.costUsd !== undefined ? usd(r.usage.costUsd) : <span className="text-dim">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const FINISHED = new Set(['done', 'cancelled']);
/** Steps that only run when something happens (PR comments, failing CI) or after the merge: not "up next". */
const ON_DEMAND_STAGES = new Set(['pr-fixes', 'ci-fixes', 'watch']);

/** What the right-hand panel leads with: where the task is and what that means for you. */
function focus(t: TaskDetail['task'], at: { title: string } | undefined, outcome: string): { badge: string; cls: string; title: string; text: string } {
  if (t.state === 'plan_review') return { badge: 'Waiting for you', cls: 'bg-amber/15 text-st-needs', title: 'Approve plan', text: 'Once approved, an agent builds it in a container and opens a PR.' };
  if (t.state === 'stuck') return { badge: 'Stuck', cls: 'bg-st-stuck/10 text-st-stuck', title: `Stuck at ${at?.title ?? 'a step'}`, text: t.stuckReason ?? 'No reason recorded.' };
  if (t.state === 'cancelled') return { badge: 'Cancelled', cls: 'bg-raise text-dim', title: 'Cancelled', text: 'The factory stopped working on this task.' };
  if (t.state === 'done') return { badge: 'Done', cls: 'bg-st-done/10 text-st-done', title: outcome, text: 'Everything below is the record of how it got there.' };
  return { badge: 'Running', cls: 'bg-st-working/10 text-st-working', title: at?.title ?? 'Running', text: 'The factory is working on it. This page updates on its own.' };
}
const TAB_LABEL: Record<TaskTab, string> = { timeline: 'Timeline', plan: 'Plan', request: 'Request', proof: 'Proof', runs: 'Runs' };

export function TaskPage() {
  const route = useRoute();
  const id = route?.kind === 'task' ? route.task : null;
  const now = useNow(5_000);
  const { data, error } = useApi<TaskDetail>(id ? `/api/tasks/${id}` : null, { task: id ?? undefined, runs: true });
  const [tab, setTab] = useQueryParam('tab', '');
  const [watchParam, setWatch] = useQueryParam('run', '');
  const [fullParam, setFull] = useQueryParam('full', '');
  // The agent run going on now, if any: its latest step shows on the Now card and the workflow.
  const liveRun = data?.runs.filter((r) => isAgentRun(r) && !r.endedAt && r.runner !== 'opencode').at(-1) ?? null;
  const live = useRunFeed(id, liveRun?.id ?? null);
  const liveText = liveRun ? doing(live.run) : null;
  const taskTitle = data?.task.title;
  const taskProject = route?.kind === 'task' ? route.project : null;
  useEffect(() => {
    if (taskTitle && taskProject && id) setCrumbTitle(`task:${taskProject}#${id}`, taskTitle);
  }, [taskTitle, taskProject, id]);
  useEffect(() => {
    // The timeline's "Show plan" link points at #plan: open the Plan tab.
    const check = () => {
      if (window.location.hash === '#plan') setTab('plan');
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, [setTab]);

  if (!route) return <State kind="loading" layout="detail" className="xl:p-6" />;
  if (error && !data) {
    return /not found|no such/i.test(error) ? (
      <State kind="empty" text={`No task #${id}.`}>
        <Link href={route.kind === 'task' ? `/p/${encodeURIComponent(route.project)}/tasks` : '/tasks'} className="mt-2 block underline underline-offset-2 hover:text-ink">
          Back to tasks
        </Link>
      </State>
    ) : (
      <State kind="error" text={error} />
    );
  }
  if (!data) return <State kind="loading" text="Loading the task…" layout="detail" className="xl:p-6" />;

  const t = data.task;
  const p = encodeURIComponent(t.project);
  const linear = safeHttp(t.linearUrl);
  const prLink = safeHttp(t.prUrl);
  const stages = stagesFor({ ...t, mergedBy: data.pr?.mergedBy, watch: data.watch, history: data.history, workflow: data.workflow });
  const current = stages.find((s) => s.state === 'now' || s.state === 'needs' || s.state === 'stuck');
  const tone = current ? stageTone(current.state) : t.state === 'done' ? 'done' : 'idle';
  const finished = FINISHED.has(t.state);
  const took = finished ? data.elapsedMs : now - Date.parse(t.createdAt);
  const tabs = TASK_TABS.filter((k) => (k === 'proof' ? Boolean(data.proof) : k === 'runs' ? data.runs.length > 0 : true));
  const activeTab: TaskTab = (tabs as readonly string[]).includes(tab) ? (tab as TaskTab) : defaultTaskTab(t.state);

  const f = focus(t, current, taskOutcome({ ...t, mergedBy: data.pr?.mergedBy }));
  // While the plan waits or the task is stuck, the timeline's card on top holds the buttons, so the box below steps aside.
  const watching = /^\d+$/.test(watchParam) ? Number(watchParam) : null;
  const full = watching !== null && fullParam === '1';
  const watch = (run: number) => setWatch(String(run));
  const stopWatching = () => {
    setWatch('');
    setFull('');
  };
  const panel = watching !== null && (
    <WatchPanel d={data} runId={watching} full={full} onClose={stopWatching} onFull={(f) => setFull(f ? '1' : '')} onRun={watch} />
  );
  const running = liveRun && stages.find((s) => s.state === 'now');
  const actionsInTimeline = activeTab === 'timeline' && (t.state === 'plan_review' || t.state === 'stuck');

  return (
    <div className="flex w-full flex-col gap-5 xl:min-h-0 xl:flex-1 xl:flex-row xl:gap-0">
      {!full && (
      <aside aria-label="Tasks" className="hidden w-72 shrink-0 overflow-y-auto border-r border-line bg-panel xl:block">
        <TaskList project={t.project} current={t.id} now={now} onWatch={watch} />
      </aside>
      )}
      {full && panel}
      {!full && (
      <>
      {/* On a narrow screen the watch view takes the page: there is no room beside it. */}
      <div className={`min-w-0 flex-col gap-5 xl:flex xl:flex-1 xl:overflow-y-auto xl:p-6 xl:sf-dots ${watching !== null ? 'hidden' : 'flex'}`}>
      <header className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold tracking-tight">
          <span className="text-dim">#{t.id}</span> {t.title}
        </h1>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-dim">
          <StatusLight tone={tone} label={taskOutcome({ ...t, mergedBy: data.pr?.mergedBy })} pulse={tone === 'working'} className="font-medium text-ink" />
          {t.linearKey &&
            (linear ? (
              <a href={linear} target="_blank" rel="noreferrer" className="hover:text-ink hover:underline underline-offset-2">
                Linear {t.linearKey}
              </a>
            ) : (
              <span>Linear {t.linearKey}</span>
            ))}
          {data.linearPending !== undefined && (
            <span className={data.linearPending ? 'text-st-stuck' : undefined} title={data.linearPending || undefined}>
              {data.linearPending ? 'Not in Linear yet: creating the issue failed, trying again on the next check' : 'Not in Linear yet'}
            </span>
          )}
          {t.prNumber && (
            <Link href={`/p/${p}/prs/${t.prNumber}`} className="hover:text-ink hover:underline underline-offset-2">
              PR #{t.prNumber}
            </Link>
          )}
          {t.prNumber && prLink && (
            <a href={prLink} target="_blank" rel="noreferrer" className="hover:text-ink hover:underline underline-offset-2">
              Open on GitHub
            </a>
          )}
          <span>
            {finished ? 'Took ' : 'Running for '}
            <span className="mono text-ink">{durationText(took)}</span>
          </span>
          <span title={data.costUsd === undefined ? 'No priced agent runs' : 'Sum of the agent runs that reported a cost'}>
            Cost <span className="mono text-ink">{usd(data.costUsd)}</span>
          </span>
          {data.workflow && (
            <Link href={`/p/${p}/pipeline`} className="hover:text-ink hover:underline underline-offset-2" title="The workflow this task runs under, fixed when it was created">
              Workflow <span className="font-medium text-ink">{data.workflow.name}</span>
            </Link>
          )}
          <span>
            Created <time dateTime={t.createdAt} title={new Date(t.createdAt).toLocaleString()}>{ago(t.createdAt, now)}</time>
          </span>
        </div>
      </header>
        <div className="xl:hidden">
          <WorkflowDots stages={stages} />
        </div>
        {!finished && !actionsInTimeline && (
          <div className="xl:hidden">
            <NextForYou d={data} />
          </div>
        )}
        <div className="hidden py-2 xl:block">
          <RunGraph
            stages={stages}
            times={stageTimes(stages, data.history, now)}
            extra={running && liveRun ? {
              [running.id]: (
                <div className="flex w-full items-center gap-2 border-t border-line pt-2">
                  <Activity aria-hidden className="size-3 shrink-0 text-dim" />
                  <span className="min-w-0 flex-1 truncate text-xs text-dim">{liveText}</span>
                  <button type="button" onClick={() => watch(liveRun.id)} className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-st-working px-2.5 py-1 text-xs font-semibold text-st-working hover:bg-st-working/10">
                    <Eye aria-hidden className="size-3" />
                    Watch
                  </button>
                </div>
              ),
            } : undefined}
          />
        </div>
        <SidePanel d={data} />
      </div>
      <RightPanel id={watching !== null ? 'watch' : 'task'} label={watching !== null ? 'Agent run' : 'Where this task is'} defaultWidth={watching !== null ? 600 : 480} expand={watching ?? undefined} className="flex min-w-0 flex-col xl:border-l xl:border-line xl:bg-panel">
        {panel || (
        <>
        <div className="flex flex-col gap-4 xl:flex-1 xl:overflow-y-auto xl:p-6">
          <div className="hidden flex-col gap-2 xl:flex">
            <span className={`self-start rounded-md px-2 py-0.5 text-xs font-semibold ${f.cls}`}>{f.badge}</span>
            <h2 className="text-2xl font-semibold tracking-tight">{f.title}</h2>
            <p className="text-sm text-dim">{f.text}</p>
          </div>
            <Tabs value={activeTab} onValueChange={(v) => setTab(v)} className="min-w-0 lg:order-1">
              <TabsList aria-label="Task sections">
                {tabs.map((k) => (
                  <TabsTrigger key={k} value={k}>
                    {TAB_LABEL[k]}
                    {k === 'timeline' && <span className="mono text-xs text-dim">{data.history.length}</span>}
                    {k === 'runs' && <span className="mono text-xs text-dim">{data.runs.length}</span>}
                  </TabsTrigger>
                ))}
              </TabsList>
              <TabsContent value="timeline">
                <section aria-label="Timeline" className={CARD}>
                  <Timeline
                    history={data.history}
                    now={now}
                    head={{ state: t.state, stuckReason: t.stuckReason, outcome: taskOutcome({ ...t, mergedBy: data.pr?.mergedBy }), finished, tookMs: took }}
                    upNext={stages.filter((s) => s.state === 'todo' && !ON_DEMAND_STAGES.has(s.id)).map((s) => s.title)}
                    actions={actionsInTimeline ? <TaskActions detail={data} /> : undefined}
                    onWatch={watch}
                    live={liveRun ? { runId: liveRun.id, text: liveText! } : undefined}
                  />
                </section>
              </TabsContent>
              <TabsContent value="plan">
                <PlanSection t={t} />
              </TabsContent>
              <TabsContent value="request">
                <section aria-labelledby="req-h" className={CARD}>
                  <h2 id="req-h" className={H2}>
                    Request
                  </h2>
                  <p className="whitespace-pre-wrap text-sm">{t.body.trim() || '(no description)'}</p>
                  {t.reviseNotes && t.state !== 'plan_review' && <p className="text-xs text-dim">Last change request: {t.reviseNotes}</p>}
                </section>
              </TabsContent>
              {data.proof && (
                <TabsContent value="proof">
                  <ProofSection taskId={t.id} p={data.proof} />
                </TabsContent>
              )}
              {data.runs.length > 0 && (
                <TabsContent value="runs">
                  <Runs d={data} now={now} />
                </TabsContent>
              )}
            </Tabs>
        </div>
        {!finished && !actionsInTimeline && (
          <div className="hidden border-t border-line p-4 xl:block">
            <NextForYou d={data} />
          </div>
        )}
        </>
        )}
      </RightPanel>
      </>
      )}
    </div>
  );
}
