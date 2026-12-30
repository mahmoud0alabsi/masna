// The Pipeline tab: the stages a project's work goes through, each with what it does, this
// project's settings for it, what sits there now, and the last 30 days.

import { locksTests } from '../workflow/workflow.ts';
import { mergeChoices } from '../agents/catalog.ts';
import { detectedFor } from './detected.ts';
import { AGENT_EFFORTS, AGENT_KINDS, AGENT_NAME, isAgentKind } from '../agents/kinds.ts';
import { agentFor, agentSettings, stepSetup, enforceSettings, prScope, workerSettings, workflowOf, yourLogin, type ProjectConfig } from '../config.ts';
import { MODEL_CHOICES, PRESET_INFO, PRESET_SETTINGS, PRESETS, stagesOf, workflowLockReason, type ModelStep } from '../workflow/workflow.ts';
import { IN_FLIGHT_STATES } from '../tasks/types.ts';
import { BUILTIN_LENSES } from '../lens-names.ts';
import { LINEAR_LABEL } from '../names.ts';
import type { Policy } from '../policy.ts';
import { ACT_IMAGE } from '../ci/local.ts';
import type { Task, TaskState } from '../tasks/types.ts';
import { approvedToMerge, autoMergeContext, identityOf, prBucket, type ApiDeps } from './views.ts';
import type { PipelineItem, PipelineStage, PipelineStageId, PipelineView, WorkflowView } from './types.ts';

const DAY = 24 * 3600_000;
export const PIPELINE_DAYS = 30;

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const runnerName = (r: string) => (isAgentKind(r) ? AGENT_NAME[r] : AGENT_NAME['claude-code']);

/** The stage a task's state sits on (a stuck task sits where it will resume). */
const STAGE_OF: Partial<Record<TaskState, PipelineStageId>> = {
  new: 'request', planning: 'plan', plan_review: 'approve', approved: 'build', building: 'build', test_review: 'write-tests', reviewing: 'review', fixing: 'fix', pr_open: 'pr',
};
export function stageOfTask(t: Pick<Task, 'state' | 'resumeState'> & { findings?: Task['findings'] }): PipelineStageId | null {
  const state = t.state === 'stuck' ? t.resumeState : t.state;
  // The same fix state covers four jobs; what the task was sent back with says which one.
  if (state === 'fixing' && t.findings?.length) {
    if (t.findings.every((f) => f.ci)) return 'ci-fixes';
    if (t.findings.every((f) => f.conflict)) return 'conflicts';
    if (t.findings.some((f) => f.author)) return 'pr-fixes';
  }
  if (t.state === 'stuck') return (state && STAGE_OF[state]) || 'plan';
  return STAGE_OF[t.state] ?? null;
}

/** Which check a task in review is on, from the run that is still open. */
const CHECK_OF: Record<string, PipelineStageId> = { test: 'tests', ci: 'local-ci', visual: 'visual', review: 'review', challenge: 'challenge' };

interface RunRow { task_id: number; role: string; started_at: string; ended_at: string | null; ok: number; title: string; source: string; usd: number | null }

export async function pipelineView(d: ApiDeps, projectId: string, now = new Date()): Promise<PipelineView | null> {
  const p = d.service.project(projectId);
  if (!p) return null;
  const mine = prScope(d.service.cfg, p) === 'mine' && yourLogin(d.service.cfg, p) !== null;
  const { ledger } = d.service;
  const since = new Date(now.getTime() - PIPELINE_DAYS * DAY).toISOString();
  let policy: Policy | null = null;
  let policyError: string | null = null;
  try {
    policy = (await d.service.policyFor(p)).policy;
  } catch (e) {
    policyError = (e as Error).message;
  }

  const tasks = d.service.tasks ? await d.service.tasks.store.list(p.id) : [];
  const runs = await ledger.db.query<RunRow>(
    `SELECT r.task_id, r.role, r.started_at, r.ended_at, r.ok, t.title, t.source, s.usd
       FROM agent_runs r JOIN tasks t ON t.id = r.task_id LEFT JOIN spend s ON s.run_id = r.id
      WHERE t.project = $1 AND r.started_at >= $2 ORDER BY r.started_at DESC`,
    [p.id, since],
  );
  const events = await ledger.db.query<{ type: string; ts: string; payload: string }>(
    "SELECT type, ts, payload FROM events WHERE project = $1 AND ts >= $2 AND (type LIKE 'task.%' OR type LIKE 'enforce.%' OR type LIKE 'revert.%') ORDER BY ts",
    [p.id, since],
  );
  const decisions = (await ledger.latestDecisions(p.id)).filter((x) => x.createdAt >= since);
  const outcomes = [...(await ledger.outcomes(p.id)).values()].filter((o) => o.state === 'merged' && (o.mergedAt ?? '') >= since);
  const auto = d.service.enforce ? await d.service.enforce.state.autoMerged(p.id) : new Set<number>();
  const tiersOn = d.service.enforce ? await d.service.enforce.state.tiersOn(p.id) : new Set<string>();
  const watches = d.service.reverts ? (await d.service.reverts.store.recent(p.id, 200)).filter((w) => w.mergedAt >= since || w.status === 'watching') : [];
  const identity = await identityOf(d.service, p);
  const a = agentSettings(p);
  // The written list, plus what the tools in this project's agent image report.
  const found = detectedFor(d, p);
  const choices = mergeChoices(MODEL_CHOICES, found);
  const defaults = found?.defaults ?? {};
  /** Which model an agent step runs on in this workflow, as the Pipeline tab shows it. */
  const modelRow = (step: ModelStep, label = 'Model') => {
    const { kind, model: m, effort } = stepSetup(p, wf.settings, step);
    const picked = choices[kind].find((c) => c.id === m);
    const usual = kind === 'opencode' ? undefined : defaults[kind];
    const name = m ? (picked?.name ?? m) : usual ? `${usual.name} (${runnerName(kind)}'s default)` : `${runnerName(kind)}'s default`;
    const level = effort ?? (m ? picked?.defaultEffort : usual?.effort);
    return { label, value: level ? `${name}, ${level} effort` : name, edit: null };
  };
  const w = workerSettings(d.service.cfg);
  const enforced = p.mode === 'enforce';
  const pipelineOn = Boolean(p.pipeline);
  const wf = workflowOf(p);
  const wfName = PRESET_INFO[wf.preset].name;
  const taskOn = pipelineOn && wf.settings.buildTasks;
  const taskOff = !pipelineOn ? 'The task pipeline is off.' : wf.settings.buildTasks ? null : `The ${wfName} workflow does not build tasks.`;
  const edit = (anchor: string) => `/p/${encodeURIComponent(p.id)}/settings#${anchor}`;
  const POLICY = 'policy';

  // A task is referred to by its number: the pages show it and link to it.
  const numOf = (id: number) => tasks.find((t) => t.id === id)?.num ?? id;
  const taskItem = (t: Task): PipelineItem => ({ kind: 'task', ref: t.num, title: t.title, since: t.updatedAt, stuck: t.state === 'stuck' ? (t.stuckReason ?? 'stuck') : null });
  // Reviews of your own PRs are tasks too, but they sit on their own step, not on the task path.
  // Runs come newest first, so the first open one per task is what it is doing now.
  const openRole = new Map<number, string>();
  for (const r of runs) if (!r.ended_at && !openRole.has(Number(r.task_id))) openRole.set(Number(r.task_id), r.role);
  const stageNow = (t: Task) =>
    t.state === 'reviewing' ? (CHECK_OF[openRole.get(t.id) ?? ''] ?? 'review') : t.state === 'building' && openRole.get(t.id) === 'tests' ? 'write-tests' : stageOfTask(t);
  const tasksAt = (id: PipelineStageId) => tasks.filter((t) => t.source !== 'pr' && stageNow(t) === id).map(taskItem);
  const runStats = (roles: string[], ownPrs = false) => {
    const mine = runs.filter((r) => roles.includes(r.role) && r.ended_at && (r.source === 'pr') === ownPrs);
    const cost = mine.reduce((s, r) => s + (r.usd ?? 0), 0);
    return {
      runs: mine.length,
      ok: mine.filter((r) => Number(r.ok) === 1).length,
      medianMs: median(mine.map((r) => Date.parse(r.ended_at!) - Date.parse(r.started_at))),
      costUsd: mine.some((r) => r.usd !== null) ? Math.round(cost * 100) / 100 : null,
      recent: mine.slice(0, 6).map((r) => ({ kind: 'task' as const, ref: numOf(Number(r.task_id)), title: r.title, at: r.ended_at!, ok: Number(r.ok) === 1, note: r.role })),
    };
  };
  const evs = (type: string) => events.filter((e) => e.type === type);
  const payload = (e: { payload: string }) => {
    try {
      return JSON.parse(e.payload) ?? {};
    } catch {
      return {};
    }
  };
  const stuckCount = (id: PipelineStageId) => tasks.filter((t) => t.source !== 'pr' && t.state === 'stuck' && stageNow(t) === id).length;

  const stages: PipelineStage[] = [];

  // ---- Task path -----------------------------------------------------------
  const created = tasks.filter((t) => t.createdAt >= since);
  stages.push({
    id: 'request', title: 'Request', path: 'task', actor: 'you', on: taskOn, off: pipelineOn ? taskOff : 'The task pipeline is off for this project.',
    does: `You describe a change, on the dashboard, as a Linear issue with the ${p.linear?.label ?? LINEAR_LABEL} label, or as a card on a GitHub board. Masna turns it into a task.`,
    config: [
      { label: 'Task pipeline', value: pipelineOn ? 'on' : 'off', edit: edit('cfg-pipe-on') },
      { label: 'Workflow', value: wf.customized.length ? `${wfName}, customized` : wfName, edit: edit('cfg-workflow') },
      { label: 'From Linear', value: p.linear ? `team ${p.linear.team}, label "${p.linear.label}"${p.linear.project ? `, project ${p.linear.project}` : ''}` : 'off', edit: edit('cfg-lin-on') },
      { label: 'From a GitHub board', value: p.board ? `cards in "${p.board.states.new}"` : 'off', edit: edit('cfg-board-on') },
    ],
    now: tasksAt('request'),
    stats: { runs: created.length, ok: created.length, stuck: 0, medianMs: null, costUsd: null, label: 'tasks created' },
    breakdown: [
      { label: 'dashboard', n: created.filter((t) => t.source === 'dashboard').length },
      { label: 'Linear', n: created.filter((t) => t.source === 'linear').length },
      { label: 'GitHub board', n: created.filter((t) => t.source === 'github').length },
    ],
    recent: created.slice(0, 6).map((t) => ({ kind: 'task', ref: t.num, title: t.title, at: t.createdAt, ok: null, note: t.source })),
  });

  const plan = runStats(['plan']);
  const { planMode } = wf.settings;
  const planOn = taskOn && planMode !== 'off';
  const planOff = !taskOn ? taskOff : planMode === 'off' ? 'Off in this workflow.' : null;
  stages.push({
    id: 'plan', title: 'Plan', path: 'task', actor: 'agent', on: planOn, off: planOff,
    does: planMode === 'task'
      ? 'Your task is the plan. An agent reads it and the repository (read-only) and lists its files, steps and tests for the later checks.'
      : 'An agent reads the repository (read-only) and writes a plan: what it will change, which files, how it will test.',
    config: [
      { label: 'Plan', value: planMode === 'write' ? 'an agent writes it' : planMode === 'task' ? 'your task is the plan' : 'off', edit: edit('cfg-workflow') },
      { label: 'Agent', value: runnerName(stepSetup(p, wf.settings, 'plan').kind), edit: null },
      modelRow('plan'),
      { label: 'Toolchain image', value: a.baseImage ?? a.stack ?? a.image, edit: edit('cfg-stack') },
      { label: 'Time limit', value: `${a.timeoutMinutes} min`, edit: edit('cfg-timeout') },
      { label: 'Container', value: `${w.containerCpus} CPUs, ${w.containerMemoryGb} GB`, edit: '/settings#workers' },
    ],
    now: tasksAt('plan'),
    stats: { ...plan, stuck: stuckCount('plan'), label: 'plans written' },
    breakdown: [],
    recent: plan.recent,
  });

  const approvals = evs('task.approved');
  const planned = new Map<number, string>();
  for (const e of evs('task.planned')) planned.set(Number(payload(e).task), e.ts);
  const waits = approvals.map((e) => Date.parse(e.ts) - Date.parse(planned.get(Number(payload(e).task)) ?? e.ts)).filter((x) => x > 0);
  const approvers = policy?.approvals ?? [];
  stages.push({
    id: 'approve', title: 'Approve', path: 'task', actor: 'you', on: planOn, off: planOff,
    does: planMode === 'task'
      ? 'You are asked only when an approver rule covers the task\'s files, the task and the code disagree, or someone else wrote it. Otherwise it starts on its own.'
      : wf.settings.planApproval === 'always'
      ? 'You read the plan and approve it, ask for changes, or cancel. Nothing is built before a person approves.'
      : 'You read the plan and approve it, ask for changes, or cancel. A plan whose files are all low risk, with no named approvers, starts without waiting.',
    config: [
      { label: 'Plan approval', value: planMode === 'task' ? 'only when needed' : wf.settings.planApproval === 'always' ? 'always wait for a person' : 'low-risk plans start on their own', edit: edit('cfg-workflow') },
      { label: 'Who approves', value: approvers.length ? approvers.map((r) => `${r.approvers.join(', ')} for ${r.paths.join(', ')}`).join('; ') + '; anyone for the rest' : 'anyone with dashboard access, or in Linear', edit: POLICY },
      { label: 'Approve in Linear', value: p.linear ? 'yes, by moving the issue' : 'off (no Linear)', edit: edit('cfg-lin-on') },
    ],
    now: tasksAt('approve'),
    stats: { runs: approvals.length, ok: approvals.length, stuck: 0, medianMs: median(waits), costUsd: null, label: 'plans approved' },
    breakdown: [{ label: 'changes asked', n: evs('task.revise_requested').length }, { label: 'cancelled', n: evs('task.cancelled').length }],
    recent: approvals.slice(-6).reverse().map((e) => {
      const id = Number(payload(e).task);
      return { kind: 'task' as const, ref: numOf(id), title: tasks.find((t) => t.id === id)?.title ?? `Task #${numOf(id)}`, at: e.ts, ok: true, note: String(payload(e).by ?? '').split('@')[0] };
    }),
  });

  const writes = locksTests(wf.settings.testFirst);
  const writing = runStats(['tests']);
  stages.push({
    id: 'write-tests', title: 'Write tests', path: 'task', actor: 'agent', on: taskOn && writes, off: !taskOn ? taskOff : writes ? null : 'Off in this workflow.',
    does: 'Before the build, a separate agent writes tests for the planned behaviour. Masna checks they fail on the old code, then locks them: the builder can run them but not change them.',
    config: [
      { label: 'Test-first', value: wf.settings.testFirst, edit: edit('cfg-workflow') },
      { label: 'Your approval', value: wf.settings.testApproval ? 'before the build' : 'not asked', edit: edit('cfg-workflow') },
      modelRow('tests'),
    ],
    now: tasksAt('write-tests'),
    stats: { ...writing, stuck: stuckCount('write-tests'), label: 'test runs written' },
    breakdown: [],
    recent: writing.recent,
  });

  const build = runStats(['build']);
  stages.push({
    id: 'build', title: 'Build', path: 'task', actor: 'agent', on: taskOn, off: taskOff,
    does: "An agent makes the change on its own branch in a container, then Masna runs the project's install and test commands.",
    config: [
      { label: 'Tasks at once', value: String(p.tasksAtOnce ?? 1), edit: edit('cfg-tasks') },
      { label: 'Agent', value: runnerName(stepSetup(p, wf.settings, 'build').kind), edit: null },
      modelRow('build'),
      { label: 'Toolchain image', value: a.baseImage ?? a.stack ?? a.image, edit: edit('cfg-stack') },
      { label: 'Install command', value: policy?.pipeline.installCommand ?? 'none', edit: POLICY },
      { label: 'Test command', value: policy?.pipeline.testCommand ?? 'none', edit: POLICY },
      { label: 'Time limit', value: `${a.timeoutMinutes} min per step`, edit: edit('cfg-timeout') },
      { label: 'Agents at once', value: `${w.agents} (${w.containerCpus} CPUs, ${w.containerMemoryGb} GB each)`, edit: '/settings#workers' },
    ],
    now: tasksAt('build'),
    stats: { ...build, stuck: stuckCount('build'), label: 'builds' },
    breakdown: [],
    recent: build.recent,
  });

  const testRuns = runStats(['test']);
  const testCommand = policy?.pipeline.testCommand ?? null;
  const noTests = policy && !testCommand ? 'No test_command in the policy.' : undefined;
  stages.push({
    id: 'tests', title: 'Tests', path: 'task', actor: 'factory', on: taskOn && !noTests, off: !taskOn ? taskOff : (noTests ?? null), ...(noTests ? { unavailable: noTests } : {}),
    does: "Masna runs the project's test command on the change. A failure blocks the pull request and sends the change back to be fixed.",
    config: [{ label: 'Test command', value: testCommand ?? 'none', edit: POLICY }],
    now: tasksAt('tests'),
    stats: { ...testRuns, stuck: stuckCount('tests'), label: 'test runs' },
    breakdown: [{ label: 'failed', n: testRuns.runs - testRuns.ok }],
    recent: testRuns.recent.map((r) => ({ ...r, note: r.ok ? 'passed' : 'failed' })),
  });

  const localRuns = runStats(['ci']);
  const localOn = taskOn && wf.settings.localCi;
  stages.push({
    id: 'local-ci', title: 'Local CI', path: 'task', actor: 'factory', on: localOn, off: !taskOn ? taskOff : wf.settings.localCi ? null : 'Off in this workflow.',
    does: "The repository's own GitHub Actions jobs run on this machine with act, before any agent reviews the change. A failing job sends the change straight back to be fixed; the review waits until CI passes. The workflow files come from the commit the task started from, and no secrets are passed.",
    config: [
      { label: 'Jobs', value: enforceSettings(p).ciChecks.length ? enforceSettings(p).ciChecks.join(', ') : 'every pull_request job', edit: edit('cfg-ci') },
      { label: 'Runs with', value: `act in a container (${ACT_IMAGE})`, edit: null },
      { label: 'Skips', value: 'macOS and Windows jobs, and jobs that need secrets: GitHub runs those', edit: null },
      { label: 'Local CI', value: wf.settings.localCi ? 'on' : 'off', edit: edit('cfg-workflow') },
    ],
    now: tasksAt('local-ci'),
    stats: { ...localRuns, stuck: 0, label: 'local CI runs' },
    breakdown: [{ label: 'failed', n: localRuns.runs - localRuns.ok }],
    recent: localRuns.recent.map((r) => ({ ...r, note: r.ok ? 'passed' : 'failed' })),
  });

  const visualRuns = runStats(['visual']);
  const noScreens = policy && !policy.proof.screenshots ? 'The policy does not set up proof.screenshots.' : undefined;
  const visualOn = taskOn && wf.settings.screenshots && !noScreens;
  stages.push({
    id: 'visual', title: 'Visual check', path: 'task', actor: 'factory', on: visualOn,
    off: !taskOn ? taskOff : !wf.settings.screenshots ? 'Off in this workflow.' : (noScreens ?? null), ...(noScreens ? { unavailable: noScreens } : {}),
    does: 'When the change touches the UI, Masna opens the changed screens and takes screenshots before the review.',
    config: [
      { label: 'Visual check', value: wf.settings.screenshots ? 'on' : 'off', edit: edit('cfg-workflow') },
      { label: 'Screens', value: policy?.proof.screenshots ? 'set up in the policy' : 'not set up', edit: POLICY },
    ],
    now: tasksAt('visual'),
    stats: { ...visualRuns, stuck: 0, label: 'visual checks' },
    breakdown: [],
    recent: visualRuns.recent,
  });

  const review = runStats(['review']);
  stages.push({
    id: 'review', title: 'Review', path: 'task', actor: 'agent', on: taskOn, off: taskOff,
    does: 'A second agent reviews the change against the plan. Blocking findings go to the Fix step, a limited number of times.',
    config: [
      { label: 'Reviewer', value: runnerName(stepSetup(p, wf.settings, 'review').kind), edit: null },
      modelRow('review', 'Review model'),
      ...(wf.settings.review === 'debate' ? [{ label: 'Challenger', value: `${runnerName(stepSetup(p, wf.settings, 'challenge').kind)}, argues with the reviewer`, edit: edit('cfg-workflow') }] : []),
      { label: 'Fix rounds', value: wf.settings.fixRounds ? `${wf.settings.fixRounds}, then it waits for you` : 'none: blocking findings wait for you', edit: edit('cfg-workflow') },
    ],
    now: tasksAt('review'),
    stats: { ...review, stuck: stuckCount('review'), label: 'reviews' },
    breakdown: [],
    recent: review.recent,
  });

  // Optional steps: the dashboard shows them only under a workflow that has them.
  // Specialists run inside the review; the step says who is asked for, by the policy or the workflow.
  const lensRuns = evs('task.lenses');
  const asked = [policy?.reviewLenses.byTier, wf.settings.specialists].some((m) => (['high', 'medium', 'low'] as const).some((l) => m?.[l]?.length)) || Boolean(policy?.reviewLenses.byPath.length);
  const specialistsOn = taskOn && wf.settings.review !== 'off' && asked;
  stages.push({
    id: 'specialists', title: 'Specialists', path: 'task', actor: 'agent', on: specialistsOn,
    off: specialistsOn ? null : !taskOn ? taskOff : wf.settings.review === 'off' ? 'Review is off, so no specialist runs.' : 'No specialist reviewer is asked for.',
    does: 'After the main review, each specialist that fits the change’s risk checks it again for one kind of problem. What they find can block it, like any other finding.',
    config: specialistsOn ? [modelRow('specialists')] : [],
    now: [],
    stats: { runs: lensRuns.length, ok: lensRuns.length, stuck: 0, medianMs: null, costUsd: null, label: 'changes checked' },
    breakdown: [],
    recent: [],
  });

  const debate = wf.settings.review === 'debate';
  const challenger = runnerName(stepSetup(p, wf.settings, 'challenge').kind);
  const challenged = runStats(['challenge']);
  const debated = evs('task.debated').map(payload);
  const sum = (k: string) => debated.reduce((s, x) => s + Number(x[k] ?? 0), 0);
  stages.push({
    id: 'challenge', title: 'Challenge', path: 'task', actor: 'agent', on: taskOn && debate, off: !taskOn ? taskOff : debate ? null : `Only when review is "debate" (the Careful workflow).`,
    does: `A second reviewer, ${challenger}, checks each finding against the code: it confirms, downgrades or refutes it, and may add serious ones it can prove. The reviewer then makes the final call on what was refuted. Only what survives can block.`,
    config: [
      { label: 'Challenger', value: wf.settings.challenger ? challenger : `${challenger} (the other vendor)`, edit: edit('cfg-workflow') },
      modelRow('challenge'),
      { label: 'Refutations', value: 'only count when they quote the code', edit: null },
    ],
    now: tasksAt('challenge'),
    stats: { ...challenged, stuck: 0, label: 'challenges' },
    breakdown: [{ label: 'agreed', n: sum('agreed') }, { label: 'downgraded', n: sum('downgraded') }, { label: 'withdrawn', n: sum('withdrawn') }, { label: 'added', n: sum('added') }],
    recent: challenged.recent,
  });

  const sentBack = evs('task.review_blocked');
  const fixRounds = wf.settings.fixRounds;
  const fixOn = taskOn && fixRounds > 0;
  stages.push({
    id: 'fix', title: 'Fix', path: 'task', actor: 'agent', on: fixOn, off: !taskOn ? taskOff : fixRounds ? null : 'Off in this workflow (0 fix rounds).',
    does: `When a check fails or the review blocks, a fix agent works on what was found, then the checks run again. After ${fixRounds} round${fixRounds === 1 ? '' : 's'} a draft PR opens and the task is yours.`,
    config: [
      { label: 'Agent', value: runnerName(stepSetup(p, wf.settings, 'fix').kind), edit: null },
      modelRow('fix', 'Fix model'),
      { label: 'Fix rounds', value: fixRounds ? `${fixRounds}, then it waits for you` : 'none: blocking findings wait for you', edit: edit('cfg-workflow') },
    ],
    now: tasksAt('fix'),
    stats: { runs: sentBack.length, ok: sentBack.length, stuck: stuckCount('fix'), medianMs: null, costUsd: null, label: 'times sent back' },
    breakdown: [],
    recent: sentBack.slice(-6).reverse().map((e) => {
      const pl = payload(e);
      const t = tasks.find((x) => x.id === Number(pl.task));
      return { kind: 'task' as const, ref: numOf(Number(pl.task)), title: t?.title ?? `Task #${numOf(Number(pl.task))}`, at: e.ts, ok: null, note: `${Number(pl.blocking ?? 0)} blocking` };
    }),
  });

  const opened = evs('task.pr_opened');
  stages.push({
    id: 'pr', title: 'Pull request', path: 'task', actor: 'factory', on: taskOn, off: taskOff,
    does: 'Masna pushes the branch and opens the pull request, with the plan, the test results and the review in its description.',
    config: [
      { label: 'Opened as', value: identity.bot ?? (identity.via === 'app' ? 'Masna’s GitHub App' : `token ${p.pushTokenEnv ?? p.tokenEnv}`), edit: '/settings#github' },
      { label: 'Unprotected default branch', value: p.allowUnprotectedBranch ? 'allowed' : 'refused', edit: edit('cfg-unprot') },
    ],
    now: tasksAt('pr'),
    stats: { runs: opened.length, ok: opened.length, stuck: stuckCount('pr'), medianMs: null, costUsd: null, label: 'PRs opened' },
    breakdown: [],
    recent: opened.slice(-6).reverse().map((e) => {
      const pl = payload(e);
      const t = tasks.find((x) => x.id === Number(pl.task));
      return { kind: 'pr' as const, ref: Number(pl.pr ?? t?.prNumber ?? 0), title: t?.title ?? `Task #${numOf(Number(pl.task))}`, at: e.ts, ok: true, note: `task #${numOf(Number(pl.task))}` };
    }),
  });

  const commentRounds = evs('task.pr_comments');
  stages.push({
    id: 'pr-fixes', title: 'Fix PR comments', path: 'task', actor: 'agent', on: taskOn && wf.settings.fixPrComments, off: !taskOn ? taskOff : wf.settings.fixPrComments ? null : 'Off in this workflow.',
    does: 'Review comments you leave on Masna’s open PR send the task back: an agent fixes them, the fix is reviewed again, and the same PR is updated with a list of the comments it worked on.',
    config: [
      { label: 'Whose comments', value: 'people who can write to the repository; not bots', edit: null },
      { label: 'Waits for', value: 'the newest comment to be 2 minutes old', edit: null },
      { label: 'Fix PR comments', value: wf.settings.fixPrComments ? 'on' : 'off', edit: edit('cfg-workflow') },
      modelRow('pr_comments'),
    ],
    now: tasksAt('pr-fixes'),
    stats: { runs: commentRounds.length, ok: commentRounds.length, stuck: 0, medianMs: null, costUsd: null, label: 'comment rounds' },
    breakdown: [],
    recent: commentRounds.slice(-6).reverse().map((e) => {
      const pl = payload(e);
      const t = tasks.find((x) => x.id === Number(pl.task));
      return { kind: 'task' as const, ref: numOf(Number(pl.task)), title: t?.title ?? `Task #${numOf(Number(pl.task))}`, at: e.ts, ok: null, note: `${Number(pl.comments ?? 0)} comment(s)` };
    }),
  });

  const ciRounds = wf.settings.ciFixRounds;
  const ciOn = ciRounds > 0 && (taskOn || (pipelineOn && wf.settings.fixOwnPrCi));
  const conflicts = evs('task.conflict');
  const resolved = evs('task.conflict_resolved');
  stages.push({
    id: 'conflicts', title: 'Resolve conflicts', path: 'task', actor: 'agent', on: taskOn && ciRounds > 0, off: !taskOn ? taskOff : ciRounds ? null : 'Off in this workflow (0 CI fix rounds).',
    does: `When Masna's open PR conflicts with the default branch, an agent merges it in and resolves the conflicts. The checks run again before the push. After ${ciRounds} ${ciRounds === 1 ? 'try' : 'tries'} the PR is yours.`,
    config: [
      { label: 'Tries', value: `${ciRounds} (the CI fix rounds setting)`, edit: edit('cfg-workflow') },
      modelRow('conflict'),
    ],
    now: tasksAt('conflicts'),
    stats: { runs: conflicts.length, ok: resolved.length, stuck: stuckCount('conflicts'), medianMs: null, costUsd: null, label: 'conflicts' },
    breakdown: [{ label: 'resolved', n: resolved.length }],
    recent: conflicts.slice(-6).reverse().map((e) => {
      const pl = payload(e);
      const t = tasks.find((x) => x.id === Number(pl.task));
      return { kind: 'task' as const, ref: numOf(Number(pl.task)), title: t?.title ?? `Task #${numOf(Number(pl.task))}`, at: e.ts, ok: null, note: `try ${Number(pl.round ?? 0)} of ${Number(pl.of ?? 0)}` };
    }),
  });
  const ciFailed = evs('task.ci_failed');
  const ciFixed = evs('task.ci_fixed');
  stages.push({
    id: 'ci-fixes', title: 'Fix failing CI', path: 'task', actor: 'agent', on: ciOn, off: !taskOn && !ciOn ? taskOff : ciRounds ? null : 'Off in this workflow (0 CI fix rounds).',
    does: `When CI fails on GitHub on Masna's open PR, an agent reads the failing job's log and pushes the smallest fix, up to ${ciRounds} round${ciRounds === 1 ? '' : 's'}. Then the PR is yours.`,
    config: [
      { label: 'CI fix rounds', value: String(ciRounds), edit: edit('cfg-workflow') },
      modelRow('ci_fix'),
      { label: 'Your own PRs', value: wf.settings.fixOwnPrCi ? 'fixed too, on your branch' : 'off', edit: edit('cfg-workflow') },
      { label: 'Never touches', value: '.github/, the policy file, secrets', edit: null },
    ],
    now: tasksAt('ci-fixes'),
    stats: { runs: ciFailed.length, ok: ciFixed.length, stuck: 0, medianMs: null, costUsd: null, label: 'CI failures' },
    breakdown: [{ label: 'fixes pushed', n: ciFixed.length }, { label: 'CI green again', n: evs('task.ci_green').length }],
    recent: ciFailed.slice(-6).reverse().map((e) => {
      const pl = payload(e);
      const t = tasks.find((x) => x.id === Number(pl.task));
      return { kind: 'task' as const, ref: numOf(Number(pl.task)), title: t?.title ?? `Task #${numOf(Number(pl.task))}`, at: e.ts, ok: null, note: `round ${Number(pl.round ?? 0)} of ${Number(pl.of ?? 0)}` };
    }),
  });

  // ---- Shared path: every PR ----------------------------------------------
  const ownOn = pipelineOn && wf.settings.reviewOwnPrs;
  const own = runStats(['review', 'challenge'], true);
  const ownReviews = tasks.filter((t) => t.source === 'pr');
  stages.push({
    id: 'own-pr-review', title: 'Review your PR', path: 'both', actor: 'agent', on: ownOn,
    off: ownOn ? null : !pipelineOn ? 'The task pipeline is off.' : 'Off in this workflow.',
    does: 'Each new commit on a PR you wrote gets the agent review: the PR is checked out in the sandbox, tests run, the reviewer (and the challenger under debate) read it, and one Masna comment on the PR is kept up to date. Nothing is pushed to your branch.',
    config: [
      { label: 'Reviewer', value: runnerName(stepSetup(p, wf.settings, 'review').kind), edit: null },
      ...(debate ? [{ label: 'Challenger', value: challenger, edit: edit('cfg-workflow') }] : []),
      { label: 'Skips', value: 'drafts, and commits already reviewed', edit: null },
    ],
    now: ownReviews.filter((t) => t.state === 'reviewing' || t.state === 'new' || t.state === 'stuck').map(taskItem),
    stats: { ...own, stuck: ownReviews.filter((t) => t.state === 'stuck').length, label: 'PR reviews' },
    breakdown: [],
    recent: own.recent,
  });

  const byVerdict = (v: string) => decisions.filter((x) => x.verdict === v).length;
  const mergeCtx = await autoMergeContext(d, p);
  const openJudged = (await ledger.latestDecisions(p.id)).filter((x) => prBucket(x, mergeCtx) === 'pending' || prBucket(x, mergeCtx) === 'needs_you');
  const outcomeMap = await ledger.outcomes(p.id);
  const stillOpen = openJudged.filter((x) => outcomeMap.get(`${p.id}#${x.prNumber}`)?.state !== 'merged' && outcomeMap.get(`${p.id}#${x.prNumber}`)?.state !== 'closed');
  const merging = new Set<number>();
  for (const x of stillOpen) if (await approvedToMerge(d, p.id, x.prNumber, x.headSha)) merging.add(x.prNumber);
  stages.push({
    id: 'gate', title: 'Gate', path: 'both', actor: 'factory', on: true, off: null,
    does: `${mine ? `Your PRs and Masna's are judged (anyone else's is left to people)` : 'Every PR on the repository is judged'}: path rules, then content checks, then (if on) an AI risk read. The highest risk wins.`,
    config: [
      { label: 'Mode', value: p.mode, edit: edit('cfg-mode-sel') },
      { label: 'Rules', value: policy ? `${policy.rules.length} path rules, ${policy.tripwires.length + policy.contentTripwires.length} tripwires, default ${policy.defaultTier}` : `policy not read: ${policyError}`, edit: POLICY },
      { label: 'AI risk read', value: policy?.llm.enabled ? `on${policy.llm.model ? ` (${policy.llm.model})` : ''}` : 'off', edit: POLICY },
      { label: 'Needs green CI', value: policy?.requireChecks ? `yes${p.enforce?.ciChecks?.length ? `: ${p.enforce.ciChecks.join(', ')}` : ''}` : 'no', edit: edit('cfg-ci') },
      { label: 'Always a person for', value: policy?.alwaysHumanAuthors.length ? policy.alwaysHumanAuthors.join(', ') : 'nobody listed', edit: POLICY },
    ],
    now: stillOpen.filter((x) => x.verdict === 'pending').slice(0, 20).map((x) => ({ kind: 'pr' as const, ref: x.prNumber, title: x.title, since: x.createdAt, stuck: null, note: 'waiting for CI' })),
    stats: { runs: decisions.length, ok: decisions.length, stuck: 0, medianMs: null, costUsd: null, label: 'PRs judged' },
    breakdown: (['low', 'medium', 'high'] as const).map((t) => ({ label: `${t} risk`, n: decisions.filter((x) => x.finalTier === t).length })).concat([
      { label: 'Masna could merge', n: byVerdict('auto_merge') + byVerdict('would_auto_merge') },
      { label: 'needed a person', n: byVerdict('needs_human') },
    ]),
    recent: decisions.slice(0, 6).map((x) => ({ kind: 'pr' as const, ref: x.prNumber, title: x.title, at: x.createdAt, ok: x.verdict !== 'needs_human', note: `${x.finalTier} · ${x.verdict.replace(/_/g, ' ')}` })),
  });

  const e = p.enforce ? enforceSettings(p) : null;
  const mergedByFactory = outcomes.filter((o) => auto.has(o.prNumber));
  stages.push({
    id: 'merge', title: 'Merge', path: 'both', actor: tiersOn.size ? 'factory' : 'you', on: enforced, off: enforced ? null : `The project is in ${p.mode} mode: Masna merges nothing, people do.`,
    does: 'In enforce mode Masna posts a required check and merges PRs in the risk tiers you switched on. Everything else waits for a person.',
    config: [
      { label: 'Tiers merged without a person', value: tiersOn.size ? [...tiersOn].join(', ') : 'none (a person merges)', edit: edit('cfg-enf') },
      { label: 'Merges as', value: e?.identity === 'token' ? `token ${e.tokenEnv}` : (identity.bot ?? 'Masna’s bot'), edit: edit('cfg-ident') },
      { label: 'Style', value: e?.style ?? 'gate', edit: edit('cfg-style') },
      { label: 'Merge method', value: e?.mergeMethod ?? 'squash', edit: edit('cfg-merge') },
      { label: 'Branch after merge', value: p.deleteBranch ? 'deleted (each PR can keep it)' : 'kept (each PR can ask to delete it)', edit: edit('cfg-delete-branch') },
    ],
    now: stillOpen.filter((x) => prBucket(x, mergeCtx) === 'needs_you' && !merging.has(x.prNumber)).slice(0, 20).map((x) => ({ kind: 'pr' as const, ref: x.prNumber, title: x.title, since: x.createdAt, stuck: null, note: `${x.finalTier} risk: waiting for you` })),
    stats: { runs: outcomes.length, ok: outcomes.length, stuck: 0, medianMs: null, costUsd: null, label: 'PRs merged' },
    breakdown: [{ label: 'by Masna', n: mergedByFactory.length }, { label: 'by a person', n: outcomes.length - mergedByFactory.length }],
    recent: outcomes.sort((x, y) => (y.mergedAt ?? '').localeCompare(x.mergedAt ?? '')).slice(0, 6).map((o) => ({ kind: 'pr' as const, ref: o.prNumber, title: decisions.find((x) => x.prNumber === o.prNumber)?.title ?? `PR #${o.prNumber}`, at: o.mergedAt ?? '', ok: !o.reverted, note: auto.has(o.prNumber) ? 'factory' : 'person' })),
  });

  const revert = e?.revert ?? 'ask';
  const watchOn = enforced && revert !== 'off';
  const watchingNow = watches.filter((x) => x.status === 'watching' || x.status === 'rerun_requested');
  stages.push({
    id: 'watch', title: 'Watch after merge', path: 'both', actor: 'factory', on: watchOn, off: watchOn ? null : enforced ? 'Reverting is off for this project.' : 'Only in enforce mode.',
    does: "After a merge to the default branch Masna watches main's CI. If the merge broke it, it reverts (or asks you first), and drops the risk tier back.",
    config: [
      { label: 'When main breaks', value: revert === 'auto' ? 'revert automatically' : revert === 'ask' ? 'open a revert PR and ask' : 'do nothing', edit: edit('cfg-revert') },
      { label: 'Watch for', value: `${e?.revertWatchHours ?? 2} h after each merge`, edit: edit('cfg-revert') },
    ],
    now: watchingNow.map((x) => ({ kind: 'pr' as const, ref: x.pr, title: x.title, since: x.mergedAt, stuck: null, note: x.status.replace(/_/g, ' ') })),
    stats: { runs: watches.length, ok: watches.filter((x) => x.status === 'clean').length, stuck: watches.filter((x) => ['reverting', 'revert_open', 'reverted', 'reported'].includes(x.status)).length, medianMs: null, costUsd: null, label: 'merges watched' },
    breakdown: [
      { label: 'clean', n: watches.filter((x) => x.status === 'clean').length },
      { label: 'reverted', n: watches.filter((x) => x.status === 'reverted' || x.status === 'revert_open' || x.status === 'reverting').length },
    ],
    recent: watches.slice(0, 6).map((x) => ({ kind: 'pr' as const, ref: x.pr, title: x.title, at: x.mergedAt, ok: x.status === 'clean' ? true : x.status === 'watching' ? null : !['reverting', 'revert_open', 'reverted', 'reported'].includes(x.status), note: x.status.replace(/_/g, ' ') })),
  });

  const running = tasks.filter((t) => IN_FLIGHT_STATES.includes(t.state));
  const workflow = {
    preset: wf.preset, name: wfName, summary: PRESET_INFO[wf.preset].summary, customized: wf.customized, hash: wf.hash, settings: wf.settings,
    stages: stagesOf(wf.settings).map(({ id, name, path, locked, on, note }) => ({ id, name, path, locked: locked ?? null, on, note: note ?? null })),
    presets: PRESETS.map((id) => ({ id, ...PRESET_INFO[id], settings: PRESET_SETTINGS[id] })),
    lockedBy: running.map((t) => ({ id: t.id, num: t.num, title: t.title, state: t.state })),
    lockReason: workflowLockReason(running),
    editable: d.service.cfg.deployment === 'individual',
    agents: { runner: a.runner, reviewer: a.reviewer },
    providers: Object.fromEntries(
      AGENT_KINDS.map((kind) => {
        const env = d.env ?? process.env;
        const names = [agentFor(p, 'build', kind).credentialEnv, agentFor(p, 'review', kind).credentialEnv];
        const set = names.find((n) => env[n]);
        return [kind, { ready: Boolean(set), env: set ?? names[0] }];
      }),
    ) as WorkflowView['providers'],
    modelChoices: choices,
    defaults,
    effortChoices: AGENT_EFFORTS,
    builtinSpecialists: Object.entries(BUILTIN_LENSES).map(([id, l]) => ({ id, ...l })),
    policySpecialists: policy?.reviewLenses ?? null,
  };
  return { project: p.id, repo: p.repo, days: PIPELINE_DAYS, policyError, pipelineOn, prs: mine ? 'mine' : 'all', workflow, stages };
}
