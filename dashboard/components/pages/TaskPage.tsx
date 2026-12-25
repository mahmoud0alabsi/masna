'use client';

// One task on one page: its title and where it stands, the pipeline, why it needs you (when it
// does), four tabs (Review, Changes, Timeline, Plan and request) and the action bar at the bottom.
// The project's other tasks are listed on the left; an agent's run opens in a panel on the right.

import { RightPanel } from '../RightPanel';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowUpRight, ChevronRight, Eye } from 'lucide-react';
import { setCrumbTitle } from '../shellEvents';
import type { PrDetail, TaskDetail } from '@api/types.ts';
import { riskChip } from '../../lib/chip';
import { lineTotals } from '../../lib/fileLink';
import { durationText, usd } from '../../lib/format';
import { stagesFor, taskOutcome } from '../../lib/pipeline';
import { prHeading } from '../../lib/prHeading';
import { flaggedFiles, prInput } from '../../lib/prStatus';
import { runRounds, summaryOf } from '../../lib/runRounds';
import { runTotals } from '../../lib/runs';
import { barLine, stateChip, taskWhy } from '../../lib/taskHead';
import { taskLanes } from '../../lib/taskLanes';
import { defaultTaskTab, TASK_TAB_LABELS, taskTabFrom, taskTabs, type TaskTab } from '../../lib/tasks';
import { stepDuration } from '../../lib/timeline';
import { doing } from '../../lib/watch';
import { externalLabel, plural, prUrl, safeHttp } from '../../lib/words';
import { Chip } from '../Chip';
import { FileList } from '../pr/FileList';
import { State } from '../State';
import { TaskActions } from '../TaskActions';
import { ActionBar } from '../task/ActionBar';
import { PlanTab } from '../task/PlanTab';
import { RequestTab } from '../task/RequestTab';
import { ReviewTab } from '../task/ReviewTab';
import { RunsTab } from '../task/RunsTab';
import { TaskList } from '../task/TaskList';
import { TaskPipeline } from '../task/TaskPipeline';
import { Timeline } from '../task/Timeline';
import { isAgentRun, WatchPanel } from '../task/WatchPanel';
import { WhyBox } from '../task/WhyBox';
import { useRunFeed } from '../task/useRunFeed';
import { Button } from '../ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';
import { useRoute } from '../useRoute';

const FINISHED = new Set(['done', 'cancelled']);
/** Steps that only run when something happens (PR comments, failing CI) or after the merge: not "up next". */
const ON_DEMAND_STAGES = new Set(['pr-fixes', 'ci-fixes', 'watch']);
const H = 'text-[13px] font-[550]';
const META_LINK = 'inline-flex items-center gap-1 underline-offset-2 hover:text-ink hover:underline';
const n = (x: number) => x.toLocaleString('en-US');

export function TaskPage() {
  const route = useRoute();
  const id = route?.kind === 'task' ? route.task : null;
  const now = useNow(5_000);
  const { data, error } = useApi<TaskDetail>(id ? `/api/tasks/${id}` : null, { task: id ?? undefined, runs: true });
  // The task's pull request in full: the gate's reasons, CI and the branch, for the Review tab and the action bar.
  const prNumber = data?.task.prNumber ?? null;
  const prProject = data?.task.project ?? null;
  const prApi = useApi<PrDetail>(prNumber && prProject ? `/api/projects/${encodeURIComponent(prProject)}/prs/${prNumber}` : null, { project: prProject ?? undefined, pr: prNumber ?? undefined, jobs: true });
  const [tab, setTab] = useQueryParam('tab', '');
  const [watchParam, setWatch] = useQueryParam('run', '');
  const [fullParam, setFull] = useQueryParam('full', '');
  // The step last picked in the pipeline, for the timeline to show.
  const [pickedStep, setPickedStep] = useState<{ at: string; n: number }>();
  // The agent run going on now, if any: its latest step shows under the pipeline.
  const liveRun = data?.runs.filter((r) => isAgentRun(r) && !r.endedAt && r.runner !== 'opencode').at(-1) ?? null;
  const live = useRunFeed(id, liveRun?.id ?? null);
  const liveText = liveRun ? doing(live.run) : null;
  const taskTitle = data?.task.title;
  const taskProject = route?.kind === 'task' ? route.project : null;
  useEffect(() => {
    if (taskTitle && taskProject && id) setCrumbTitle(`task:${taskProject}#${id}`, taskTitle);
  }, [taskTitle, taskProject, id]);
  useEffect(() => {
    // Links inside the page (and old links from outside) name a part by its anchor: #plan, #findings,
    // #proof, #runs. Open the tab that holds it, then bring the part into view once it is drawn.
    const check = () => {
      const anchor = window.location.hash.slice(1);
      const to = taskTabFrom(anchor);
      if (!to) return;
      setTab(to);
      setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ block: 'start' }), 80);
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
  const pr = prApi.data && prApi.data.taskId === t.id ? prApi.data : null;
  const linear = safeHttp(t.linearUrl);
  const gh = safeHttp(t.prUrl) ?? (pr && t.prNumber ? prUrl(pr.repo, t.prNumber) : null);
  const mergedBy = data.pr?.mergedBy;
  const outcome = taskOutcome({ ...t, mergedBy });
  const stages = stagesFor({ ...t, mergedBy, watch: data.watch, history: data.history, workflow: data.workflow });
  const rounds = runRounds({ history: data.history, task: t, settings: data.workflow?.settings });
  const running = data.runs.some((r) => !r.endedAt);
  const lanes = taskLanes({
    summary: summaryOf(rounds, t),
    stages,
    taskState: t.state,
    gateTier: data.decision?.finalTier ?? data.pr?.gate?.tier,
    pr: data.pr,
    tests: data.tests,
    testApproval: data.workflow?.settings.testApproval,
    busy: running,
  });
  const finished = FINISHED.has(t.state);
  const took = finished ? data.elapsedMs : now - Date.parse(t.createdAt);
  const agentMs = runTotals(data.runs, now).agentMs;

  const chip = stateChip(data);
  const why = taskWhy(data, pr);
  const hasBar = barLine(data, pr) !== null;
  const waitingOn = prHeading(data);
  const risk = data.decision?.finalTier ?? data.pr?.gate?.tier;
  const files = pr?.files.length ? pr.files : (data.pr?.files ?? []);
  const lines = lineTotals(files);

  const tabs = taskTabs({ review: Boolean(data.proof || data.pr || data.tests || t.findings.length), changes: Boolean(data.pr) });
  const asked = taskTabFrom(tab);
  const activeTab: TaskTab = asked && tabs.includes(asked) ? asked : (() => {
    const first = defaultTaskTab(t.state, running ? null : data.pr?.waiting);
    return tabs.includes(first) ? first : 'timeline';
  })();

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

  return (
    <div className="flex w-full flex-col xl:min-h-0 xl:flex-1 xl:flex-row">
      {!full && (
        // Beside an open agent run there is room for the list only on a very wide screen.
        <aside aria-label="Tasks" className={`relative hidden w-[340px] shrink-0 overflow-y-auto border-r border-line ${watching !== null ? '2xl:block' : 'xl:block'}`}>
          <TaskList project={t.project} current={t.id} now={now} onWatch={watch} />
        </aside>
      )}
      {full && panel}
      {!full && (
        <>
          {/* On a narrow screen the watch view takes the page: there is no room beside it. */}
          <div className={`relative min-w-0 flex-col xl:flex xl:flex-1 xl:overflow-y-auto ${watching !== null ? 'hidden' : 'flex'}`}>
            <div className="flex flex-1 flex-col gap-5 pb-6 xl:px-[26px] xl:pt-5">
              <header className="flex flex-col gap-2.5">
                <h1 className="max-w-[34ch] font-display text-[23px] leading-[1.14] font-medium tracking-[-0.035em] text-balance sm:text-[27px]">
                  <span className="text-faint">#{t.id}</span> {t.title}
                </h1>
                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[12.5px] text-dim">
                  <Chip tone={chip.tone}>{chip.label}</Chip>
                  {risk && <Chip tone={riskChip(risk)}>{risk.charAt(0).toUpperCase() + risk.slice(1)} risk</Chip>}
                  {files.length > 0 && (
                    <span>
                      {plural(files.length, 'file')}{' '}
                      <span className="font-mono text-xs">
                        <span className="text-ok">+{n(lines.added)}</span> <span className="text-bad">−{n(lines.removed)}</span>
                      </span>
                    </span>
                  )}
                  {t.prNumber &&
                    (gh ? (
                      <a href={gh} target="_blank" rel="noreferrer" className={META_LINK} title="Open the pull request on GitHub">
                        PR #{t.prNumber}
                        <ArrowUpRight aria-hidden className="size-3" />
                      </a>
                    ) : (
                      <span>PR #{t.prNumber}</span>
                    ))}
                  {externalLabel(t) &&
                    (linear ? (
                      <a href={linear} target="_blank" rel="noreferrer" className={META_LINK}>
                        {externalLabel(t)}
                        <ArrowUpRight aria-hidden className="size-3" />
                      </a>
                    ) : (
                      <span>{externalLabel(t)}</span>
                    ))}
                  {data.linearPending !== undefined && (
                    <span className={data.linearPending ? 'text-bad' : undefined} title={data.linearPending || undefined}>
                      {data.pendingBoard
                        ? data.linearPending ? 'Not on the board yet: adding the card failed, trying again on the next check' : 'Not on the board yet'
                        : data.linearPending ? 'Not in Linear yet: creating the issue failed, trying again on the next check' : 'Not in Linear yet'}
                    </span>
                  )}
                  <span title={agentMs > 0 ? `${stepDuration(agentMs)} of agent time` : undefined}>
                    {finished ? 'Took ' : 'Running for '}
                    <span className="mono text-ink">{durationText(took)}</span>
                  </span>
                  <span title={data.costUsd === undefined ? 'No priced agent runs' : 'Sum of the agent runs that reported a cost'}>
                    <span className="mono text-ink">{usd(data.costUsd)}</span>
                  </span>
                  {t.fixRounds > 0 && (
                    <span>
                      <span className="mono text-ink">
                        {t.fixRounds} of {t.fixGrant}
                      </span>{' '}
                      fix rounds
                    </span>
                  )}
                  {data.workflow && (
                    <Link href={`/p/${p}/pipeline`} className={META_LINK} title="The workflow this task runs under, fixed when it was created">
                      {data.workflow.name} workflow
                    </Link>
                  )}
                  {/* With no action bar, the one thing a person can still do is stop the task. */}
                  {!hasBar && !finished && (
                    <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
                      <TaskActions detail={data} only={['cancel']} />
                    </span>
                  )}
                </div>
              </header>

              <div className="flex flex-col gap-2">
                <TaskPipeline
                  lanes={lanes}
                  onOpen={(at) => {
                    setTab('timeline');
                    setPickedStep((p) => ({ at, n: (p?.n ?? 0) + 1 }));
                  }}
                  onWatch={liveRun ? () => watch(liveRun.id) : undefined}
                />
                {liveRun && (
                  <div className="flex items-center gap-2.5 rounded-[10px] bg-sunk py-1.5 pr-1.5 pl-3 ring-1 ring-line ring-inset">
                    <span aria-hidden className="size-2 shrink-0 rounded-full bg-agent sf-pulse" />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-dim">{liveText}</span>
                    <Button type="button" variant="outline" size="sm" onClick={() => watch(liveRun.id)}>
                      <Eye aria-hidden className="size-3.5" />
                      Watch the agent
                    </Button>
                  </div>
                )}
              </div>

              {why && <WhyBox why={why} />}

              <Tabs value={activeTab} onValueChange={(v) => setTab(v)} className="min-w-0 gap-4">
                <TabsList aria-label="Task sections" className="border-b border-line pb-2">
                  {tabs.map((k) => (
                    <TabsTrigger key={k} value={k}>
                      {TASK_TAB_LABELS[k]}
                      {k === 'changes' && files.length > 0 && <span className="mono font-normal text-faint">{files.length}</span>}
                    </TabsTrigger>
                  ))}
                </TabsList>
                {tabs.includes('review') && (
                  <TabsContent value="review">
                    <ReviewTab d={data} pr={pr} prError={prApi.error} now={now} whyShown={Boolean(why && pr)} onPrChanged={() => void prApi.reload()} />
                  </TabsContent>
                )}
                {tabs.includes('changes') && (
                  <TabsContent value="changes">
                    <FileList
                      files={files}
                      flagged={pr?.history.length ? flaggedFiles(prInput(pr, false)) : new Map()}
                      gh={gh}
                      empty="The gate has not read this pull request’s files yet."
                    />
                  </TabsContent>
                )}
                <TabsContent value="timeline" className="flex flex-col gap-4">
                  <section aria-label="Timeline">
                    <Timeline
                      history={data.history}
                      now={now}
                      head={{ waitingOn: waitingOn && t.prNumber ? { title: waitingOn.card, you: waitingOn.you } : undefined, state: t.state, stuckReason: t.stuckReason, outcome, finished, tookMs: took }}
                      upNext={stages.filter((s) => s.state === 'todo' && !ON_DEMAND_STAGES.has(s.id)).map((s) => s.title)}
                      onWatch={watch}
                      focus={pickedStep}
                      live={liveRun ? { runId: liveRun.id, text: liveText! } : undefined}
                    />
                  </section>
                  {data.runs.length > 0 && (
                    <details id="runs" className="group scroll-mt-24 border-t border-line pt-3">
                      <summary className={`flex cursor-pointer list-none items-center gap-1.5 ${H} [&::-webkit-details-marker]:hidden`}>
                        <ChevronRight aria-hidden className="size-3.5 text-dim transition-transform group-open:rotate-90" />
                        Agent and check runs
                        <span className="mono font-normal text-faint">{data.runs.length}</span>
                      </summary>
                      <div className="pt-3">
                        <RunsTab d={data} now={now} onWatch={watch} />
                      </div>
                    </details>
                  )}
                </TabsContent>
                <TabsContent value="plan" className="flex flex-col gap-3">
                  <h2 id="request" className={`scroll-mt-24 ${H}`}>
                    Request
                  </h2>
                  <RequestTab t={t} now={now} />
                  <h2 className={`mt-3 ${H}`}>Plan</h2>
                  <PlanTab t={t} checklist={data.proof?.checklist ?? null} overlaps={data.overlaps} />
                </TabsContent>
              </Tabs>
            </div>
            <ActionBar detail={data} pr={pr} className="-mx-4 -mb-6 px-4 md:-mx-8 md:px-8 xl:mx-0 xl:mb-0 xl:px-[26px]" />
          </div>
          {watching !== null && (
            <RightPanel id="watch" label="Agent run" defaultWidth={600} expand={watching} className="flex min-w-0 flex-col xl:border-l xl:border-line">
              {panel}
            </RightPanel>
          )}
        </>
      )}
    </div>
  );
}
