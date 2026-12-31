'use client';

// One task on one page: a small trail, its title and what it took, the pipeline, then its tabs
// (Now while agents work, Review, Changes, Proof, Timeline, Plan and request) and the action bar
// at the bottom. Why it needs you, when it does, is the first thing on the tab it opens on; the
// Review tab always opens with it, or with what happened.
// The project's other tasks are listed on the left; an agent's run opens in a panel on the right.

import { RightPanel } from '../RightPanel';
import Link from 'next/link';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Eye } from 'lucide-react';
import { setCrumbTitle } from '../shellEvents';
import type { DiffView, PrDetail, TaskDetail } from '@api/types.ts';
import type { ChipTone } from '../../lib/chip';
import { diffStamp } from '../../lib/diff';
import { findingList } from '../../lib/findings';
import { stagesFor, taskOutcome } from '../../lib/pipeline';
import { prHeading } from '../../lib/prHeading';
import { hasProof, proofMark } from '../../lib/proof';
import { runRounds, summaryOf } from '../../lib/runRounds';
import { runTotals } from '../../lib/runs';
import { inboxHref, taskHref, workflowHref } from '../../lib/route';
import { barLine, headMeta, taskCrumb, taskWhy } from '../../lib/taskHead';
import { taskLanes } from '../../lib/taskLanes';
import { catchingUp, HOLD_MS, paneLoads, paneSlow, paneView, SAY_MS, SLOW_MS } from '../../lib/taskPane';
import { stepDuration } from '../../lib/timeline';
import { defaultTaskTab, TASK_TAB_LABELS, followAnchor, taskTabFrom, taskTabs, type TaskTab } from '../../lib/tasks';
import { doing } from '../../lib/watch';
import { externalLabel, plural, prUrl, safeHttp } from '../../lib/words';
import { Chip } from '../Chip';
import { LoadingLine, Spinner, WAIT_DIM, WAIT_FADE } from '../LoadingLine';
import { ChangesView } from '../diff/ChangesView';
import { FindingActions, FixPicks, FixPicksBar } from '../task/Findings';
import { ScrollHints, useKeepInView, useScrollEdges } from '../ScrollHints';
import { State } from '../State';
import { ActionBar } from '../task/ActionBar';
import { NowTab } from '../task/NowTab';
import { PlanAndRequest } from '../task/PlanAndRequest';
import { ProofTab } from '../task/ProofTab';
import { PullRequestGroup } from '../task/PullRequest';
import { RequestTab } from '../task/RequestTab';
import { ReviewTab } from '../task/ReviewTab';
import { RunsTab } from '../task/RunsTab';
import { TaskList } from '../task/TaskList';
import { TaskPipeline } from '../task/TaskPipeline';
import { Timeline } from '../task/Timeline';
import { isAgentRun, WatchPanel } from '../task/WatchPanel';
import { WhyBox } from '../task/WhyBox';
import { ManualSteps } from '../task/ManualSteps';
import { useRunFeed } from '../task/useRunFeed';
import { Button } from '../ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { useApi } from '../useApi';
import { InboxSelect } from '../useInbox';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';
import { useRoute } from '../useRoute';

const FINISHED = new Set(['done', 'cancelled']);
/** Steps that only run when something happens (PR comments, failing CI) or after the merge: not "up next". */
const ON_DEMAND_STAGES = new Set(['pr-fixes', 'ci-fixes', 'watch']);
const H = 'text-[13px] font-[550]';
/** A state said as a word takes the colour of who acts. */
const WORD_INK: Record<ChipTone, string> = { you: 'text-you', agent: 'text-agent', masna: 'text-masna', ok: 'text-ok', bad: 'text-bad', neutral: 'text-dim' };
const n = (x: number) => x.toLocaleString('en-US');

/** How long the pane has waited for the task named by `key`: 0, then each mark as it passes. */
function useWaited(key: string, waiting: boolean, marks: number[] = [HOLD_MS, SLOW_MS]): number {
  const [ms, setMs] = useState(0);
  useEffect(() => {
    setMs(0);
    if (!waiting) return;
    const timers = marks.map((at) => setTimeout(() => setMs(at), at));
    return () => timers.forEach(clearTimeout);
    // The marks are constants of the caller, not something that changes.
  }, [key, waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  return ms;
}

/** Where the agent run's panel is, which decides whether there is room for the list. */
type RunPanel = 'closed' | 'side' | 'full';

/** Said over a pane that has waited long, so a request that hangs is not silent. */
function StillLoading() {
  return (
    <p role="status" className="pointer-events-none absolute inset-x-0 top-[min(50%,40vh)] z-20 flex -translate-y-1/2 justify-center">
      <span className="rounded-full bg-panel px-3 py-1.5 text-[12.5px] text-dim shadow-card ring-1 ring-line-2 ring-inset">Still loading…</span>
    </p>
  );
}

/** Said at the top of an open task that has not caught up with its own news yet. */
function CatchingUp({ text }: { text: string }) {
  return (
    <p role="status" className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-end px-4">
      <span className="flex items-center gap-2 rounded-full bg-panel px-3 py-1.5 text-[12.5px] text-ink shadow-card ring-1 ring-line-2 ring-inset">
        <Spinner className="text-masna" />
        {text}
      </span>
    </p>
  );
}

/**
 * The page's frame: the list on the left, which stays exactly as it is while you move between
 * tasks, and the task beside it. Only the task side waits for a task to load: it keeps the one
 * that was open, dimmed under the loading line, until the next is read (a task opened before is
 * shown at once), and with nothing to keep it stays empty under the same line.
 */
export function TaskPage() {
  const route = useRoute();
  // The address holds the task's number in its project; everything else is asked for by its id.
  const num = route?.kind === 'task' ? route.task : null;
  const at = useApi<{ id: number }>(route?.kind === 'task' ? `/api/projects/${encodeURIComponent(route.project)}/tasks/${route.task}` : null, { project: route?.kind === 'task' ? route.project : undefined }, { keep: true });
  const id = at.data?.id ?? null;
  const now = useNow(30_000);
  const { data, error, refreshing, updating } = useApi<TaskDetail>(id ? `/api/tasks/${id}` : null, { task: id ?? undefined, runs: true }, { keep: true });
  // The task that was open last, kept on screen while the next one is read.
  const last = useRef<TaskDetail | null>(null);
  if (data) last.current = data;
  const previous = last.current;
  const failed = Boolean((error || at.error) && !data);
  const waitedMs = useWaited(String(num), (!data && !failed) || refreshing);
  // The list shows a task's new state at once: the pane says so when it takes longer to follow.
  const behindMs = useWaited(String(num), updating !== null, [HOLD_MS, SAY_MS, SLOW_MS]);
  const [runPanel, setRunPanel] = useState<RunPanel>('closed');
  // The open task's own way to watch a run, for the list's "watch the agent" line.
  const watchRun = useRef<((run: number) => void) | null>(null);
  const inInbox = useContext(InboxSelect) !== null;
  const routeProject = route?.kind === 'task' ? route.project : null;
  // On a task's own page a row changes the address without loading a new page, so the list stays.
  const openHere = useCallback(
    (task: number) => {
      // A state of its own (not the router's), so the router takes the new address as a move it should follow.
      if (routeProject) history.pushState(null, '', taskHref(routeProject, task));
    },
    [routeProject],
  );

  // Before the address is read there is nothing to draw: the frame comes with it, a moment later.
  if (!route || route.kind !== 'task' || num === null) return <div className="w-full xl:flex-1" />;
  const view = paneView({ loaded: Boolean(data), failed, previous: Boolean(previous), waitedMs });
  const shown = view === 'task' ? data : view === 'held' || view === 'dimmed' ? previous : null;
  const loads = paneLoads({ view, refreshing, waitedMs });
  const slow = paneSlow({ view, waitedMs });
  // Not over another task's dimmed page: that one is waiting for something else.
  const caughtUp = view === 'task' ? catchingUp(updating, behindMs) : null;
  const listProject = (data ?? previous)?.task.project ?? route.project;
  // Beside an open agent run there is room for the list only on a very wide screen.
  const listAt = runPanel === 'full' ? '' : runPanel === 'side' ? '2xl:block' : 'xl:block';

  return (
    <div className="flex w-full flex-col xl:min-h-0 xl:flex-1 xl:flex-row">
      <aside aria-label="Tasks" className={`sf-list relative hidden w-[340px] shrink-0 overflow-y-auto border-r border-line ${listAt}`}>
        <TaskList project={listProject} current={num} loading={loads || view === 'empty'} now={now} onWatch={(run) => watchRun.current?.(run)} onOpen={inInbox ? undefined : openHere} />
      </aside>
      {shown ? (
        // The pane that waits: the line runs along its top edge, above the task that fades under it.
        <div className="relative flex min-w-0 flex-col xl:min-h-0 xl:flex-1">
          <LoadingLine show={loads || behindMs >= HOLD_MS} label={loads ? `Loading task #${num}` : `Updating task #${num}`} />
          <TaskBody key={shown.task.id} data={shown} stale={view !== 'task'} dimmed={view === 'dimmed'} onRunPanel={setRunPanel} watchRun={watchRun} />
          {caughtUp && <CatchingUp text={caughtUp} />}
          {slow && <StillLoading />}
        </div>
      ) : view === 'empty' ? (
        // Nothing was open before: the pane stays empty under the same line, with no drawing of a task.
        <div aria-busy className="relative min-h-[50vh] min-w-0 xl:min-h-0 xl:flex-1">
          <LoadingLine show={loads} label={`Loading task #${num}`} />
          {slow && <StillLoading />}
        </div>
      ) : (
        <div className="min-w-0 xl:flex-1 xl:overflow-y-auto xl:p-6">
          {/not found|no such/i.test(error ?? at.error ?? '') ? (
            <State kind="empty" text={`No task #${num}.`}>
              <Link href={`/p/${encodeURIComponent(route.project)}/tasks`} className="sf-tap mt-2 block underline underline-offset-2 hover:text-ink">
                Back to tasks
              </Link>
            </State>
          ) : (
            <State kind="error" text={error ?? at.error ?? ''} />
          )}
        </div>
      )}
    </div>
  );
}

/** One task: its head, its tabs and its action bar, and the agent run opened from it. */
function TaskBody({ data, stale, dimmed, onRunPanel, watchRun }: {
  data: TaskDetail;
  /** Another task is on its way: this one stays to look at, and cannot be acted on. */
  stale: boolean;
  dimmed: boolean;
  onRunPanel: (at: RunPanel) => void;
  watchRun: { current: ((run: number) => void) | null };
}) {
  const id = data.task.id;
  const taskNum = data.task.num;
  const now = useNow(5_000);
  // The task's pull request in full: the gate's reasons, CI and the branch, for the Review and Proof tabs and the action bar.
  const prNumber = data.task.prNumber ?? null;
  const prProject = data.task.project;
  const prApi = useApi<PrDetail>(prNumber ? `/api/projects/${encodeURIComponent(prProject)}/prs/${prNumber}` : null, { project: prProject, pr: prNumber ?? undefined, jobs: true }, { keep: true });
  // Its diff and what to read of it, for the Review and Changes tabs. The same answer is kept while a refresh brings nothing new.
  const diffApi = useApi<DiffView>(prNumber || data.unpushed ? `/api/tasks/${id}/diff` : null, { task: id, project: prProject, pr: prNumber ?? undefined }, { keep: true });
  const lastDiff = useRef<{ stamp: string; diff: DiffView } | null>(null);
  const diff = useMemo(() => {
    if (!diffApi.data) return null;
    const stamp = diffStamp(diffApi.data);
    if (lastDiff.current?.stamp !== stamp) lastDiff.current = { stamp, diff: diffApi.data };
    return lastDiff.current.diff;
  }, [diffApi.data]);
  const findings = data.task.findings;
  const notes = useMemo(() => findingList(findings).look, [findings]);
  const fixable = useMemo(() => findings.flatMap((f) => (f.key && !f.dismissed ? [f.key] : [])), [findings]);
  const [tab, setTab] = useQueryParam('tab', '');
  const [fileParam, setFile] = useQueryParam('file', '');
  const [watchParam, setWatch] = useQueryParam('run', '');
  const [fullParam, setFull] = useQueryParam('full', '');
  // The step last picked in the pipeline, for the timeline to show.
  const [pickedStep, setPickedStep] = useState<{ at: string; n: number }>();
  // The agent run going on now, if any: its latest step shows under the pipeline.
  const liveRun = data.runs.filter((r) => isAgentRun(r) && !r.endedAt && r.runner !== 'opencode').at(-1) ?? null;
  const live = useRunFeed(id, liveRun?.id ?? null);
  const liveText = liveRun ? doing(live.run) : null;
  const taskTitle = data.task.title;
  const route = useRoute();
  const taskProject = route?.kind === 'task' ? route.project : null;
  useEffect(() => {
    if (taskTitle && taskProject && !stale) setCrumbTitle(`task:${taskProject}#${taskNum}`, taskTitle);
  }, [taskTitle, taskProject, taskNum, stale]);
  useEffect(() => {
    // Links inside the page (and old links from outside) name a part by its anchor: #plan, #findings,
    // #proof, #tests, #gate, #runs. Open the tab that holds it, then bring the part into view once it is drawn.
    const check = () => {
      const anchor = followAnchor(window, setTab);
      if (!anchor) return;
      setTimeout(() => {
        const part = document.getElementById(anchor);
        // A part that is folded away (how the gate decided, the pull request) opens when it is named.
        if (part instanceof HTMLDetailsElement) part.open = true;
        part?.scrollIntoView({ block: 'start' });
      }, 80);
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, [setTab]);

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
  const lastRun = data.runs.filter((r) => !r.endedAt).at(-1) ?? null;
  const lanes = taskLanes({
    planOff: data.workflow?.settings.planMode === 'off',
    summary: summaryOf(rounds, t),
    stages,
    taskState: t.state,
    gateTier: data.decision?.finalTier ?? data.pr?.gate?.tier,
    pr: data.pr,
    tests: data.tests,
    testApproval: data.workflow?.settings.testApproval,
    busy: running,
    paused: Boolean(t.held) && !running,
    findings: t.findings.length,
    runningFor: lastRun ? stepDuration(Math.max(0, now - Date.parse(lastRun.startedAt))) : undefined,
  });
  const finished = FINISHED.has(t.state);
  const took = finished ? data.elapsedMs : now - Date.parse(t.createdAt);

  const why = taskWhy(data, pr);
  const waitingOn = prHeading(data);
  const risk = data.decision?.finalTier ?? data.pr?.gate?.tier;
  const files = pr?.files.length ? pr.files : (data.pr?.files ?? []);
  const meta = headMeta(data, { now, risk, files, agentMs: runTotals(data.runs, now).agentMs });
  const card = externalLabel(t);
  const crumb = taskCrumb(t, { project: inboxHref(t.project), pr: gh, card: card ? { label: card, href: linear } : null });

  const tabs = taskTabs({
    now: running && !finished,
    review: Boolean(data.proof || data.pr || data.tests || t.findings.length || t.state === 'stuck'),
    changes: Boolean(data.pr || data.unpushed),
    proof: hasProof(data, t.state),
  });
  const mark = proofMark(data);
  // The tab the task opens on is also the one that says why it needs you.
  const home: TaskTab = (() => {
    const first = defaultTaskTab(t.state, data.pr?.waiting, running);
    return tabs.includes(first) ? first : 'timeline';
  })();
  const asked = taskTabFrom(tab);
  const activeTab: TaskTab = asked && tabs.includes(asked) ? asked : home;
  const ruleHref = `/p/${p}/settings#gate`;
  // The tabs scroll sideways inside their own row when they do not fit; the open one stays in view.
  const tabRow = useRef<HTMLDivElement>(null);
  const tabEdges = useScrollEdges(tabRow);
  useKeepInView(tabRow, '[data-state=active]', activeTab);

  const watching = /^\d+$/.test(watchParam) ? Number(watchParam) : null;
  const full = watching !== null && fullParam === '1';
  // Where the page was scrolled to when a run was opened, so that leaving the run returns there:
  // the task's own pane, and whatever scrolls around it on a narrower screen.
  const pane = useRef<HTMLDivElement>(null);
  const place = useRef<{ pane: number; around: [Element, number][] } | null>(null);
  const watch = (run: number) => {
    if (watching === null && pane.current) {
      const around: [Element, number][] = [];
      for (let el = pane.current.parentElement; el; el = el.parentElement) if (el.scrollTop) around.push([el, el.scrollTop]);
      place.current = { pane: pane.current.scrollTop, around };
    }
    setWatch(String(run));
  };
  const stopWatching = () => {
    setWatch('');
    setFull('');
  };
  useLayoutEffect(() => {
    const at = place.current;
    if (watching !== null || !at) return;
    place.current = null;
    if (pane.current) pane.current.scrollTop = at.pane;
    for (const [el, top] of at.around) el.scrollTop = top;
  }, [watching]);
  const panel = watching !== null && (
    <WatchPanel d={data} runId={watching} full={full} backTo={TASK_TAB_LABELS[activeTab]} onClose={stopWatching} onFull={(f) => setFull(f ? '1' : '')} onRun={watch} />
  );
  const PAD = 'px-0 xl:px-[26px]';
  const BODY = `flex flex-col gap-[22px] pt-5 pb-7 ${PAD}`;

  const runPanel: RunPanel = watching === null ? 'closed' : full ? 'full' : 'side';
  // The frame around this task hides its list while the run's panel needs the room, before the next paint.
  useLayoutEffect(() => {
    onRunPanel(runPanel);
    return () => onRunPanel('closed');
  }, [runPanel, onRunPanel]);
  useEffect(() => {
    watchRun.current = watch;
    return () => {
      watchRun.current = null;
    };
  });

  return (
    <div inert={stale} aria-busy={stale || undefined} className={`flex min-w-0 flex-col ${WAIT_FADE} xl:min-h-0 xl:flex-1 xl:flex-row ${dimmed ? WAIT_DIM : ''}`}>
      {full && panel}
      {!full && (
        <>
          {/* On a narrow screen the watch view takes the page: there is no room beside it. */}
          <div ref={pane} className={`relative min-w-0 flex-col xl:flex xl:flex-1 xl:overflow-y-auto ${watching !== null ? 'hidden' : 'flex'}`}>
            <FixPicks task={t.id} state={t.state} valid={fixable}>
            <Tabs value={activeTab} onValueChange={(v) => setTab(v)} className="min-w-0 flex-1 gap-0">
              <header className={`border-b border-line xl:pt-4 ${PAD}`}>
                <nav aria-label="Where this task is from" className="flex flex-wrap items-center gap-[5px] text-xs text-dim">
                  {crumb.map((c, i) => {
                    const cls = c.aside ? 'sf-tap ml-2 text-masna underline underline-offset-2' : c.href ? 'sf-tap underline-offset-2 hover:text-ink hover:underline' : '';
                    return (
                      <span key={c.label} className="contents">
                        {i > 0 && !c.aside && <ChevronRight aria-hidden className="size-3 text-faint" />}
                        {!c.href ? (
                          <span className={c.aside ? 'ml-2' : undefined}>{c.label}</span>
                        ) : c.external ? (
                          <a href={c.href} target="_blank" rel="noreferrer" className={cls} title={c.aside ? undefined : 'Open the pull request on GitHub'}>
                            {c.label}
                          </a>
                        ) : (
                          <Link href={c.href} className={cls}>
                            {c.label}
                          </Link>
                        )}
                      </span>
                    );
                  })}
                  {data.linearPending !== undefined && (
                    <span className={`ml-2 ${data.linearPending ? 'text-bad' : ''}`} title={data.linearPending || undefined}>
                      {data.pendingBoard
                        ? data.linearPending ? 'Not on the board yet: adding the card failed, trying again on the next check' : 'Not on the board yet'
                        : data.linearPending ? 'Not in Linear yet: creating the issue failed, trying again on the next check' : 'Not in Linear yet'}
                    </span>
                  )}
                </nav>
                <h1 className="mt-1.5 mb-2.5 max-w-[30ch] font-display text-[23px] leading-[1.12] font-medium tracking-[-0.035em] text-balance sm:text-[27px]">{t.title}</h1>
                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[12.5px] text-dim">
                  {meta.map((m, i) =>
                    m.kind === 'chip' ? (
                      <Chip key={i} tone={m.tone}>
                        {m.label}
                      </Chip>
                    ) : m.kind === 'word' ? (
                      <span key={i} className={`font-semibold ${WORD_INK[m.tone]}`}>
                        {m.label}
                      </span>
                    ) : m.kind === 'lines' ? (
                      <span key={i} className="contents">
                        <span>{plural(m.files, 'file')}</span>
                        <span className="font-mono">
                          <span className="text-ok">+{n(m.added)}</span> <span className="text-bad">−{n(m.removed)}</span>
                        </span>
                      </span>
                    ) : (
                      <span key={i} title={m.title}>
                        {m.text}
                      </span>
                    ),
                  )}
                </div>

                <div className="mt-3.5 mb-0.5">
                  <div data-tour="pipeline">
                    <TaskPipeline
                      lanes={lanes}
                      onOpen={(at) => {
                        setTab('timeline');
                        setPickedStep((p) => ({ at, n: (p?.n ?? 0) + 1 }));
                      }}
                      onWatch={liveRun ? () => watch(liveRun.id) : undefined}
                    />
                  </div>
                </div>
                {/* Away from the Now tab, one line still says an agent is at work and lets you watch it. */}
                {liveRun && activeTab !== 'now' && (
                  <div className="mt-2 flex items-center gap-2.5 rounded-[10px] bg-sunk py-1.5 pr-1.5 pl-3 ring-1 ring-line ring-inset">
                    <span aria-hidden className="size-2 shrink-0 rounded-full bg-agent sf-pulse" />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-dim">{liveText}</span>
                    <Button type="button" variant="outline" size="sm" onClick={() => watch(liveRun.id)}>
                      <Eye aria-hidden className="size-3.5" />
                      Watch the agent
                    </Button>
                  </div>
                )}

                <div className="relative mt-2.5">
                  <ScrollHints edges={tabEdges} className="top-0 bottom-2" />
                  <TabsList ref={tabRow} aria-label="Task sections" className="m-0 px-0 pt-0 pb-2">
                    {tabs.map((k) => (
                      <TabsTrigger key={k} value={k}>
                        {TASK_TAB_LABELS[k]}
                        {k === 'changes' && files.length > 0 && <span className="font-normal text-faint">{files.length}</span>}
                        {k === 'proof' && mark && (
                          <span className={`font-normal ${mark.tone === 'bad' ? 'text-bad' : mark.tone === 'you' ? 'text-you' : 'text-faint'}`}>
                            {mark.text}
                          </span>
                        )}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </div>
              </header>

              {data.steps && (
                <div className={`${PAD} pt-4`}>
                  <ManualSteps task={t.id} state={t.state} steps={data.steps} />
                </div>
              )}

              {tabs.includes('now') && (
                <TabsContent value="now" className={BODY}>
                  <NowTab detail={data} run={liveRun} feed={live.run} running={lastRun} onWatch={watch} />
                </TabsContent>
              )}
              {tabs.includes('review') && (
                <TabsContent value="review" className={BODY}>
                  <ReviewTab
                    d={data}
                    pr={pr}
                    prError={prApi.error}
                    now={now}
                    ruleHref={ruleHref}
                    diff={diff && diff.taskId === t.id ? diff : null}
                    diffError={diffApi.error}
                    gh={gh}
                    onOpenFile={(path) => {
                      if (path) setFile(path);
                      setTab('changes');
                    }}
                    onProof={tabs.includes('proof') ? () => setTab('proof') : undefined}
                  />
                </TabsContent>
              )}
              {tabs.includes('changes') && (
                <TabsContent value="changes" className="flex flex-col max-md:-mx-4">
                  <ChangesView
                    diff={diff && diff.taskId === t.id ? diff : null}
                    error={diffApi.error}
                    findings={notes}
                    selected={fileParam}
                    onSelect={setFile}
                    gh={gh}
                    noteActions={(f) => <FindingActions task={t.id} state={t.state} finding={f} asks={data.asks} />}
                  />
                </TabsContent>
              )}
              {tabs.includes('proof') && (
                <TabsContent value="proof" className={BODY}>
                  <ProofTab d={data} />
                </TabsContent>
              )}
              <TabsContent value="timeline" className={`${BODY} !gap-4`}>
                {why && home === 'timeline' && <WhyBox why={why} ruleHref={ruleHref} />}
                <section aria-label="Timeline">
                  <Timeline
                    history={data.history}
                    now={now}
                    head={{ waitingOn: waitingOn && t.prNumber ? { title: waitingOn.card, you: waitingOn.you } : undefined, state: t.state, stuckReason: t.stuckReason, outcome, finished, tookMs: took }}
                    upNext={stages.filter((s) => s.state === 'todo' && !ON_DEMAND_STAGES.has(s.id)).map((s) => s.title)}
                    onWatch={watch}
                    focus={pickedStep}
                    onFocused={() => setPickedStep(undefined)}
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
                {/* With an action bar the pull request's own facts open from its line; without one they close the timeline. */}
                {data.pr && !barLine(data, pr) && <PullRequestGroup d={data} pr={pr} prError={prApi.error} onPrChanged={() => void prApi.reload()} />}
              </TabsContent>
              <TabsContent value="plan" className={BODY}>
                {why && home === 'plan' && <WhyBox why={why} ruleHref={ruleHref} />}
                <PlanAndRequest d={data} now={now} workflow={data.workflow ? { name: data.workflow.name, href: workflowHref(t.project) } : undefined} />
              </TabsContent>
            </Tabs>
            {/* The bottom dock: what is ticked to fix, then the action bar. One sticky block, so the
                first always sits on the second and neither is ever under the other. Only its own
                parts take a tap: the page beside the ticked findings stays usable. */}
            <div className="pointer-events-none sticky bottom-0 z-20 -mx-4 -mb-6 flex flex-col md:-bottom-6 md:-mx-8 xl:bottom-0 xl:mx-0 xl:mb-0 [&>*]:pointer-events-auto">
              <FixPicksBar className="mx-auto mt-4 mb-2" />
              <ActionBar detail={data} pr={pr} prError={prApi.error} onPrChanged={() => void prApi.reload()} className="px-4 md:px-8 xl:px-[26px]" />
            </div>
            </FixPicks>
          </div>
          {watching !== null && (
            <RightPanel id="watch" label="Agent run" defaultWidth={600} fold={false} className="flex min-w-0 flex-col xl:border-l xl:border-line">
              {panel}
            </RightPanel>
          )}
        </>
      )}
    </div>
  );
}
