'use client';

import { RightPanel } from '../RightPanel';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { setCrumbTitle } from '../shellEvents';
import type { TaskDetail } from '@api/types.ts';
import { ago, durationText, usd } from '../../lib/format';
import { stagesFor, stageTone, taskOutcome } from '../../lib/pipeline';
import { runRounds, summaryOf } from '../../lib/runRounds';
import { externalLabel, safeHttp } from '../../lib/words';
import { defaultTaskTab, TASK_TABS, type TaskTab } from '../../lib/tasks';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { useQueryParam } from '../useQuery';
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
import { PlanTab } from '../task/PlanTab';
import { ProofTab } from '../task/ProofTab';
import { RequestTab } from '../task/RequestTab';
import { RunsTab } from '../task/RunsTab';
import { prHeading } from '../../lib/prHeading';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';

const CARD = 'flex flex-col gap-2 rounded-lg border border-line bg-panel p-4';
const FINISHED = new Set(['done', 'cancelled']);
/** Steps that only run when something happens (PR comments, failing CI) or after the merge: not "up next". */
const ON_DEMAND_STAGES = new Set(['pr-fixes', 'ci-fixes', 'watch']);

/** What the right-hand panel leads with: where the task is and what that means for you. */
function focus(t: TaskDetail['task'], at: { title: string } | undefined, outcome: string): { badge: string; cls: string; title: string; text: string } {
  if (t.state === 'plan_review') return { badge: 'Waiting for you', cls: 'bg-amber/15 text-st-needs', title: 'Approve plan', text: 'Once approved, an agent builds it in a container and opens a PR.' };
  if (t.state === 'test_review') return { badge: 'Waiting for you', cls: 'bg-amber/15 text-st-needs', title: 'Check the tests', text: 'They were written before any code changed. Once you approve them they are locked and the build starts.' };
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
  // The step last picked in the graph, for the timeline to show.
  const [pickedStep, setPickedStep] = useState<{ at: string; n: number }>();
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
  const rounds = runRounds({ history: data.history, task: t, settings: data.workflow?.settings });
  const tone = current ? stageTone(current.state) : t.state === 'done' ? 'done' : 'idle';
  const finished = FINISHED.has(t.state);
  const took = finished ? data.elapsedMs : now - Date.parse(t.createdAt);
  const tabs = TASK_TABS.filter((k) => (k === 'proof' ? Boolean(data.proof) : k === 'runs' ? data.runs.length > 0 : true));
  const activeTab: TaskTab = (tabs as readonly string[]).includes(tab) ? (tab as TaskTab) : defaultTaskTab(t.state);

  // An open PR with nothing running is waiting on someone: the heading says who.
  const pr = prHeading(data);
  const f = pr ?? focus(t, current, taskOutcome({ ...t, mergedBy: data.pr?.mergedBy }));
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
  const actionsInTimeline = activeTab === 'timeline' && (t.state === 'plan_review' || t.state === 'test_review' || t.state === 'stuck');

  return (
    <div className="flex w-full flex-col gap-5 xl:min-h-0 xl:flex-1 xl:flex-row xl:gap-0">
      {!full && (
      <aside aria-label="Tasks" className="relative hidden w-72 shrink-0 overflow-y-auto border-r border-line bg-panel xl:block">
        <TaskList project={t.project} current={t.id} now={now} onWatch={watch} />
      </aside>
      )}
      {full && panel}
      {!full && (
      <>
      {/* On a narrow screen the watch view takes the page: there is no room beside it. */}
      <div className={`relative min-w-0 flex-col gap-5 xl:flex xl:flex-1 xl:overflow-y-auto xl:p-6 xl:sf-dots ${watching !== null ? 'hidden' : 'flex'}`}>
      <header className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold tracking-tight">
          <span className="text-dim">#{t.id}</span> {t.title}
        </h1>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-dim">
          <StatusLight tone={tone} label={taskOutcome({ ...t, mergedBy: data.pr?.mergedBy })} pulse={tone === 'working'} className="font-medium text-ink" />
          {externalLabel(t) &&
            (linear ? (
              <a href={linear} target="_blank" rel="noreferrer" className="hover:text-ink hover:underline underline-offset-2">
                {externalLabel(t)}
              </a>
            ) : (
              <span>{externalLabel(t)}</span>
            ))}
          {data.linearPending !== undefined && (
            <span className={data.linearPending ? 'text-st-stuck' : undefined} title={data.linearPending || undefined}>
              {data.pendingBoard
                ? data.linearPending ? 'Not on the board yet: adding the card failed, trying again on the next check' : 'Not on the board yet'
                : data.linearPending ? 'Not in Linear yet: creating the issue failed, trying again on the next check' : 'Not in Linear yet'}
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
            rounds={rounds}
            summary={summaryOf(rounds, t)}
            gate={data.decision ? { state: 'done', fact: `${data.decision.finalTier} risk` } : { state: finished ? 'skipped' : 'todo', fact: '' }}
            onOpen={(at) => {
              setTab('timeline');
              setPickedStep((p) => ({ at, n: (p?.n ?? 0) + 1 }));
            }}
            live={running && liveRun ? (
                <div className="flex w-full items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5">
                  <Activity aria-hidden className="size-3 shrink-0 text-dim" />
                  <span className="min-w-0 flex-1 truncate text-xs text-dim">{liveText}</span>
                  <button type="button" onClick={() => watch(liveRun.id)} className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-st-working px-2.5 py-1 text-xs font-semibold text-st-working hover:bg-st-working/10">
                    <Eye aria-hidden className="size-3" />
                    Watch
                  </button>
                </div>
            ) : undefined}
          />
        </div>
        <SidePanel d={data} />
      </div>
      <RightPanel id={watching !== null ? 'watch' : 'task'} label={watching !== null ? 'Agent run' : 'Where this task is'} defaultWidth={watching !== null ? 600 : 480} expand={watching ?? undefined} className="flex min-w-0 flex-col xl:border-l xl:border-line xl:bg-panel">
        {panel || (
        <>
        <div className="relative flex flex-col gap-4 xl:flex-1 xl:overflow-y-auto xl:p-6">
          <div className="hidden flex-col gap-2 xl:flex">
            <span className={`self-start rounded-md px-2 py-0.5 text-xs font-semibold ${f.cls}`}>{f.badge}</span>
            <h2 className="text-2xl font-semibold tracking-tight">{f.title}</h2>
            <p className="text-sm text-dim">{f.text}</p>
            {pr && t.prNumber && (
              <div className="flex flex-wrap gap-2">
                <Link href={`/p/${p}/prs/${t.prNumber}`} className="rounded-md bg-ink px-3 py-1.5 text-xs font-semibold text-panel hover:opacity-90 focus-visible:outline-2 focus-visible:outline-st-working">
                  {pr.action} #{t.prNumber}
                </Link>
                {prLink && (
                  <a href={prLink} target="_blank" rel="noreferrer" className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-raise focus-visible:outline-2 focus-visible:outline-st-working">
                    Open on GitHub
                  </a>
                )}
              </div>
            )}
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
                    head={{ waitingOn: pr && t.prNumber ? { title: pr.card, you: pr.you } : undefined, state: t.state, stuckReason: t.stuckReason, outcome: taskOutcome({ ...t, mergedBy: data.pr?.mergedBy }), finished, tookMs: took }}
                    upNext={stages.filter((s) => s.state === 'todo' && !ON_DEMAND_STAGES.has(s.id)).map((s) => s.title)}
                    actions={actionsInTimeline ? <TaskActions detail={data} /> : undefined}
                    onWatch={watch}
                    focus={pickedStep}
                    live={liveRun ? { runId: liveRun.id, text: liveText! } : undefined}
                  />
                </section>
              </TabsContent>
              <TabsContent value="plan">
                <PlanTab t={t} checklist={data.proof?.checklist ?? null} overlaps={data.overlaps} />
              </TabsContent>
              <TabsContent value="request">
                <RequestTab t={t} now={now} />
              </TabsContent>
              {data.proof && (
                <TabsContent value="proof">
                  <ProofTab taskId={t.id} p={data.proof} findings={t.findings} open={!finished} />
                </TabsContent>
              )}
              {data.runs.length > 0 && (
                <TabsContent value="runs">
                  <RunsTab d={data} now={now} onWatch={watch} />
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
