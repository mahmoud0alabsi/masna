import { manualStepsKey, type ManualStep } from '../tasks/manual-steps.ts';
import { Late } from '../kept.ts';
import type { PlanReader } from '../limits-live.ts';
import { holdOf, type Hold } from '../tasks/holds.ts';
import { detectedFor } from './detected.ts';
import type { AgentSignIns, Detected } from '../agents/catalog.ts';
import { dismissedKey, findingKey, type Dismissed } from '../tasks/asks.ts';
import { findingLogKey, type FindingLog } from '../tasks/finding-log.ts';
import { earlierPlansKey, parseEarlierPlans } from '../tasks/earlier-plans.ts';
import { overlapsOf } from '../tasks/overlap.ts';
import { waitFor } from '../tasks/slots.ts';
import { isBoardCard } from '../tasks/types.ts';
// Read views for the dashboard API. Each one gathers what a screen shows from the engine's
// own stores; nothing here writes.

import path from 'node:path';
import { AGENT_NAME } from '../agents/kinds.ts';
import { loggedResult, readRunEvents, runEventsFile } from '../agents/run-log.ts';
import { containerLimits } from '../agents/runner.ts';
import { agentSettings, projectWorkspace } from '../config.ts';
import { editableOf } from './config-edit.ts';
import { STACK_NAMES, STACKS } from '../agents/stacks.ts';
import { appConfigured, appTokens } from '../hosts/identity.ts';
import { requiredApprovers } from '../tasks/approvals.ts';
import { enforceSettings, prScope, yourLogin, type EnforceSettings, type ProjectConfig } from '../config.ts';
import { currentMonth, type SpendStore } from '../cost/spend.ts';
import { EnforceState, graduationReport, type DropBack, type KillState } from '../enforce/state.ts';
import type { LedgerEvent, Outcome, StoredDecision } from '../ledger.ts';
import { buildReport, type TierStats } from '../outcomes.ts';
import { ProofStore } from '../proof/store.ts';
import { RevertStore, type MergeWatch, type WatchStatus } from '../revert/store.ts';
import type { MachineInfo } from '../machine.ts';
import { branchBlocked, mergeBlocked, branchChoiceLocked } from './merge-here.ts';
import { branchChoice, branchResult, deletesAfterMerge } from '../enforce/branch-cleanup.ts';
import type { PullRequestFacts } from '../types.ts';
import type { FactoryService } from '../service.ts';
import { boardErrorKey } from '../board/sync.ts';
import { linkErrorKey, skippedKey, type SkippedIssue } from '../linear/sync.ts';
import { TaskStore } from '../tasks/store.ts';
import { PRESET_INFO, type PresetName, type WorkflowSettings } from '../workflow/workflow.ts';
import { buildHistory } from './history.ts';
import { settleRuns } from '../tasks/runs.ts';
import { parseReasons } from './reasons.ts';
import { readingInput } from './diff.ts';
import { diffSnapshotKey, parseSnapshot } from '../tasks/diff-snapshot.ts';
import { splitReading } from './reading.ts';
import type { AgentRun, Task, TaskState } from '../tasks/types.ts';
import type {
  RunFeed,
  NowKind, CiState, PrFilter, PrRow, BranchView,
  AgentNow, CanvasEdge, CanvasItem, EnforceViewJson, FeedEntry, LedgerView, OrchestrationView, PrDetail, PrListView,
  ProjectHealthView, ProjectSummary, SettingsView, GitHubIdentityView, SettingsPart, Signal, SpendView, Stage, TaskDetail, TaskPr, TaskRow, TaskWorkflowView,
  SkippedView, HeldTask } from './types.ts';

/** Everything the Settings page shows about enforcement for one project. */
export interface EnforceView {
  p: ProjectConfig;
  settings: EnforceSettings;
  tiers: TierStats[];
  on: Set<string>;
  killed: KillState;
  /** What the repo policy allows per tier; null when the policy could not be read. */
  policyAuto: Record<'low' | 'medium', 'auto' | 'human'> | null;
  /** Branch-rule mismatches; null when the rules were not read (project not enforcing). */
  problems: string[] | null;
  rulesError?: string;
  dropBacks: DropBack[];
  recent: LedgerEvent[];
}

export interface ApiDeps {
  service: FactoryService;
  spend: SpendStore;
  now?: () => number;
  /** How the server runs, for the factory Settings page. */
  serve?: { webhooks: boolean; password: boolean };
  /** The plan's figures from Claude Code on this machine; without it, only what runs report. */
  plan?: PlanReader;
  /** Where agent sign-ins are looked up; the process's own unless a test passes one. */
  env?: Record<string, string | undefined>;
  /** What this machine can give the factory (Docker's limits); tests pass a fixed one. */
  machine?: () => Promise<MachineInfo>;
  /** The models the tools in an agent image report; absent, the written list is all there is. */
  detected?: (image: string, signIns: AgentSignIns) => Detected | null;
}

const MIN = 60_000;
const MERGED_STAYS_MS = 15 * MIN;
const REVERTED_STAYS_MS = 24 * 60 * MIN;
const FEED_SIZE = 30;

const tasksOf = (d: ApiDeps) => d.service.tasks?.store ?? new TaskStore(d.service.ledger);
const revertsOf = (d: ApiDeps) => d.service.reverts?.store ?? new RevertStore(d.service.ledger.db);
const nowOf = (d: ApiDeps) => (d.now ?? Date.now)();

/** Where a merge watch sits: null means it is finished and leaves the canvas. */
export function signalOfWatch(status: WatchStatus, updatedAt: string, now: number): Signal | null {
  switch (status) {
    case 'watching':
    case 'rerun_requested':
      return 'running';
    case 'reverting':
    case 'revert_open':
    case 'reported':
      return 'broke_main';
    case 'unconfirmed':
      return 'needs_person';
    case 'reverted':
      return now - Date.parse(updatedAt) < REVERTED_STAYS_MS ? 'broke_main' : null;
    default:
      return null;
  }
}

function stageOfTaskState(s: TaskState | null): Stage {
  if (s === 'building' || s === 'test_review' || s === 'reviewing' || s === 'fixing') return 'building';
  if (s === 'pr_open') return 'gate';
  return 'tasks';
}

const heldView = (h: Hold): HeldTask => ({ reason: h.reason, ...(h.spent === undefined ? {} : { spent: h.spent, limit: h.limit }) });

function taskItem(t: Task, held?: Hold | null): CanvasItem {
  const stage = t.state === 'stuck' ? stageOfTaskState(t.resumeState) : stageOfTaskState(t.state);
  const signal: Signal = held || t.state === 'plan_review' || t.state === 'test_review' || t.state === 'stuck' ? 'needs_person' : t.state === 'pr_open' ? 'idle' : 'running';
  const subtitle = held ? (held.reason === 'paused' ? 'paused' : 'paused at its cost limit') : t.state === 'stuck' ? `stuck: ${t.stuckReason ?? ''}`.slice(0, 120) : t.state.replaceAll('_', ' ');
  return { id: `task:${t.id}`, kind: 'task', stage, signal, title: t.title, subtitle, task: t.id, num: t.num, pr: t.prNumber ?? undefined, updatedAt: t.updatedAt };
}

const WATCH_WORDS: Record<WatchStatus, string> = {
  watching: 'watching CI after the merge', rerun_requested: 're-running CI', reverting: 'opening a revert', revert_open: 'revert open',
  reverted: 'reverted', reported: 'broke main, reported', skipped: 'skipped', unconfirmed: 'CI result unclear', clean: 'clean',
};

const cap = (s: unknown) => String(s ?? '').replace(/^./, (c) => c.toUpperCase());

/** One plain sentence per ledger event, for the feed. */
export function eventText(e: LedgerEvent): string {
  const pl = e.payload ?? {};
  const map: Record<string, () => string> = {
    'gate.decision': () => `PR #${pl.pr}: ${String(pl.verdict ?? '').replaceAll('_', ' ')} (${pl.final_tier} risk)`,
    'pr.outcome': () => `PR #${pl.prNumber} ${pl.state}${pl.reverted ? ', reverted' : ''}`,
    'report.posted': () => `PR #${pl.pr}: posted the decision`,
    'task.created': () => `Task created from ${pl.source}`,
    'task.planning': () => 'Planning started',
    'task.planned': () => (pl.mode === 'off' ? 'No plan written, waiting for you' : `${pl.mode === 'task' ? 'Task read as the plan' : 'Plan written'} (${pl.files} files)`),
    'task.plan_skipped': () => 'Planning skipped',
    'task.approved': () => `Plan approved by ${pl.by ?? pl.approved_by ?? 'someone'}`,
    'task.revise_requested': () => 'Changes to the plan requested',
    'task.building': () => 'Build started',
    'task.built': () => `Built (${pl.files} files changed)`,
    'task.lenses': () => `Also reviewed by ${Array.isArray(pl.lenses) ? pl.lenses.join(', ') : 'specialists'}`,
    'task.probed': () => `Ran ${pl.ran ?? 0} reviewer tests: ${pl.confirmed ?? 0} confirmed, ${pl.dropped ?? 0} dropped`,
    'task.review_blocked': () => `Review found ${pl.blocking ?? 0} blocking problems`,
    'task.fixed': () => `Fix round ${pl.round} done`,
    'task.findings_settled': () => 'Nothing left that blocks',
    'task.paused': () => (pl.reason === 'cost limit' ? 'Paused at its cost limit' : `Paused by ${pl.by ?? 'someone'}`),
    'task.resumed': () => `Resumed by ${pl.by ?? 'someone'}`,
    'task.accepted': () => `Accepted as it is by ${pl.by ?? 'someone'}, ${pl.open ?? 0} findings open`,
    'task.conflict': () => `PR #${pl.pr} conflicts with the default branch: resolving (try ${pl.round} of ${pl.of})`,
    'task.conflict_resolved': () => `Merged the default branch into PR #${pl.pr}${Array.isArray(pl.files) && pl.files.length ? ` and resolved ${pl.files.length} conflicting file${pl.files.length === 1 ? '' : 's'}` : ''}`,
    'task.pr_opened': () => `PR #${pl.pr} opened`,
    'task.step_failed': () => `Step failed: ${String(pl.error ?? '').slice(0, 120)}`,
    'task.stuck': () => `Stuck: ${String(pl.reason ?? '').slice(0, 120)}`,
    'task.retried': () => (Number(pl.more) > 0 ? `${Number(pl.more)} more fix round${Number(pl.more) === 1 ? '' : 's'} allowed by ${pl.by}` : `Retried by ${pl.by}`),
    'task.fix_requested': () => {
      const n = Array.isArray(pl.findings) ? pl.findings.length : 1;
      return `Fix asked for ${n} finding${n === 1 ? '' : 's'}${pl.pr ? ` on PR #${pl.pr}` : ''} by ${pl.by ?? 'someone'}`;
    },
    'task.sent_back': () => `PR #${pl.pr} sent back with a note by ${pl.by ?? 'someone'}`,
    'task.hint': () => `Hint given to the agents by ${pl.by ?? 'someone'}`,
    'task.note': () => `${pl.stop ? 'Agent stopped and redirected' : 'Note sent to the agents'} by ${pl.by ?? 'someone'}`,
    'task.note_delivered': () => 'The working agent got the note',
    'task.note_missed': () => 'The note waits for the next agent',
    'task.finding_dismissed': () => `Finding set aside as not a problem by ${pl.by ?? 'someone'}`,
    'task.finding_restored': () => `Finding brought back by ${pl.by ?? 'someone'}`,
    'task.cancelled': () => 'Cancelled',
    'task.done': () => 'Task done',
    'task.back_to_plan': () => 'Back to the plan',
    'task.reopened': () => (pl.from === 'github' ? 'Moved back on the GitHub board: a new task took over the card' : 'Reopened in Linear: a new task took over the issue'),
    'enforce.kill_on': () => `Auto-merging stopped by ${pl.by}`,
    'enforce.kill_off': () => `Auto-merging resumed by ${pl.by}`,
    'enforce.tier_on': () => `Auto-merge switched on for ${pl.tier} risk by ${pl.by}`,
    'enforce.tier_off': () => `${cap(pl.tier)} risk sent back to a person by ${pl.by}`,
    'enforce.approved': () => `PR #${pl.pr} approved by ${pl.by}`,
    'enforce.merged': () => (pl.approved_by ? `PR #${pl.pr} merged, approved by ${pl.approved_by}` : `PR #${pl.pr} merged by Masna`),
    'enforce.merge_refused': () => `PR #${pl.pr}: GitHub refused the merge`,
    'enforce.enqueued': () => `PR #${pl.pr} added to the merge queue`,
    'enforce.auto_merge_enabled': () => `PR #${pl.pr}: GitHub auto-merge turned on`,
    'enforce.branch_updated': () => `PR #${pl.pr}: branch updated`,
    'enforce.disarmed': () => `PR #${pl.pr} taken out of auto-merge`,
    'enforce.disarm_failed': () => `PR #${pl.pr}: could not take it out of auto-merge`,
    'enforce.disarm_gave_up': () => `PR #${pl.pr}: gave up taking it out of auto-merge`,
    'enforce.group_checked': () => `Merge group checked (${Array.isArray(pl.prs) ? pl.prs.length : 0} PRs)`,
    'branch.deleted': () => `PR #${pl.pr}: branch ${pl.branch} deleted${pl.by && pl.by !== 'masna' ? ` by ${pl.by}` : ''}`,
    'branch.restored': () => `PR #${pl.pr}: branch ${pl.branch} restored by ${pl.by}`,
    'branch.gone': () => `PR #${pl.pr}: branch ${pl.branch} was already deleted`,
    'branch.kept': () => `PR #${pl.pr}: branch ${pl.branch} kept (${pl.reason})`,
    'branch.failed': () => `PR #${pl.pr}: could not delete branch ${pl.branch} (${pl.reason})`,
    'branch.choice': () => `PR #${pl.pr}: branch ${pl.choice === 'keep' ? 'kept after merge' : pl.choice === 'delete' ? 'deleted after merge' : 'follows the project setting'} (${pl.by})`,
    'enforce.drop_back': () => `${cap(pl.tier)} risk sent back to a person after PR #${pl.pr}`,
    'task.unprotected_push': () => 'Pushed without branch protection',
    'task.adopted': () => 'Existing branch adopted',
    'task.linked': () => (pl.board ? 'Added to the GitHub board' : 'Linked to Linear'),
    'task.synced': () => (pl.from === 'github' ? 'Synced from the GitHub board' : 'Synced from Linear'),
    'task.plan_stale': () => 'Plan out of date',
    'task.pr_after_cancel': () => `PR #${pl.pr} opened after cancel`,
    'task.tests_written': () => `Tests ${pl.rewritten ? 'rewritten' : 'written first'} (${Number(pl.files ?? 0) + Number(pl.hidden ?? 0)} files)`,
    'task.tests_skipped': () => 'No tests written first',
    'task.tests_rewrite': () => 'Tests sent back to their writer',
    'task.tests_waiting': () => 'Tests held for your approval',
    'task.tests_disputed': () => 'The build agent says a locked test is wrong',
    'task.tests_approved': () => `Tests approved by ${pl.by ?? 'someone'}`,
    'task.tests_kept': () => `Tests kept as they are by ${pl.by ?? 'someone'}`,
    'task.tests_revise': () => 'Changes to the tests requested',
    'task.tests_restored': () => 'Locked tests put back',
    'task.local_ci': () => {
      if (pl.note) return `Could not run your CI on this computer: ${String(pl.note).slice(0, 120)}`;
      const failed = (Array.isArray(pl.jobs) ? pl.jobs : []).filter((j: { ok?: boolean; skipped?: unknown }) => j?.ok === false && !j.skipped).map((j: { name?: unknown }) => String(j.name));
      return failed.length ? `Ran your CI on this computer: ${failed.join(', ')} failed` : 'Ran your CI on this computer: it passed';
    },
    'task.reviewing': () => 'Review started',
    'task.debated': () => {
      const parts = ['agreed', 'downgraded', 'contested', 'withdrawn', 'added'].filter((k) => Number(pl[k]) > 0).map((k) => `${pl[k]} ${k}`);
      return `The challenger went through the review: ${parts.length ? parts.join(', ') : 'nothing to argue about'}`;
    },
    'task.pr_review_requested': () => `Your PR #${pl.pr} came in for review`,
    'task.pr_reviewed': () => `PR #${pl.pr} reviewed: ${Number(pl.findings ?? 0)} findings, ${Number(pl.blocking ?? 0)} blocking`,
    'task.pr_comments': () => `${Number(pl.comments ?? 0)} review comment${Number(pl.comments) === 1 ? '' : 's'} on PR #${pl.pr}`,
    'task.comment_skipped': () => `Skipped a comment on PR #${pl.pr}: not from your account`,
    'task.pr_ci_fix_requested': () => `Asked for a CI fix on PR #${pl.pr}`,
    'task.ci_failed': () => `CI failed on PR #${pl.pr}`,
    'task.ci_fixed': () => `CI fix pushed to PR #${pl.pr}`,
    'task.ci_green': () => `CI passes again on PR #${pl.pr}`,
    'task.step_preparing': () => `Preparing manual step ${pl.step}`,
    'task.step_prepared': () => (pl.ready ? `Manual step ${pl.step} is ready for your approval` : `Manual step ${pl.step} is yours to do`),
    'task.step_pushed': () => `Manual step ${pl.step} approved by ${pl.by} and pushed`,
    'task.step_redo': () => `Changes to manual step ${pl.step} asked for`,
    'task.step_done': () => `Manual step ${pl.step} marked done`,
    'config.changed': () => 'Settings changed',
    'config.workers_changed': () => `Limits set to ${pl.jobs} jobs and ${pl.agents} agents at once`,
    'config.project_added': () => 'Project added',
    'config.key_saved': () => `Key ${pl.name ?? ''} saved`.replace('  ', ' '),
    'config.approver_set': () => 'Approver set',
    'config.policy_pr_opened': () => `PR #${pl.pr} opened with the policy file`,
    'config.file_pr_saved': () => `PR #${pl.pr} ${pl.opened === false ? 'updated' : 'opened'} with ${pl.path}`,
    'github_app.created': () => 'GitHub bot created',
    'github_app.connected': () => 'GitHub bot connected',
    'github_app.disconnected': () => 'GitHub bot disconnected',
  };
  if (map[e.type]) return map[e.type]();
  if (e.type.startsWith('revert.')) {
    const status = e.type.slice(7) as WatchStatus;
    return `PR #${pl.pr}: ${WATCH_WORDS[status] ?? 'main checked after the merge'}`;
  }
  // A type with no words of its own yet: say what family it is, never its internal name.
  const family: [string, string][] = [['task.', 'Task updated'], ['enforce.', 'Auto-merge updated'], ['branch.', 'Branch updated'], ['config.', 'Settings changed'], ['gate.', 'Pull request judged'], ['pr.', 'Pull request updated']];
  return family.find(([p]) => e.type.startsWith(p))?.[1] ?? 'Something was recorded';
}

function eventSignal(e: LedgerEvent): Signal {
  const pl = e.payload ?? {};
  if (e.type.startsWith('revert.')) return signalOfWatch(e.type.slice(7) as WatchStatus, e.ts, Date.parse(e.ts)) ?? 'idle';
  if (e.type === 'task.stuck' || e.type === 'task.planned' || e.type === 'enforce.kill_on') return 'needs_person';
  if (e.type === 'gate.decision' && (pl.verdict === 'needs_human' || pl.verdict === 'blocked')) return 'needs_person';
  if ((e.type === 'pr.outcome' && pl.state === 'merged') || e.type === 'task.done') return 'done';
  return 'idle';
}

const numbersOf = (tasks: Task[]): Map<number, number> => new Map(tasks.map((t) => [t.id, t.num]));

function feedEntry(e: LedgerEvent, nums: Map<number, number>): FeedEntry {
  const pl = e.payload ?? {};
  const pr = typeof pl.pr === 'number' ? pl.pr : typeof pl.prNumber === 'number' ? pl.prNumber : undefined;
  return { seq: e.seq, ts: e.ts, project: e.project, type: e.type, text: eventText(e), pr, task: typeof pl.task === 'number' ? pl.task : undefined, num: typeof pl.task === 'number' ? nums.get(pl.task) : undefined, signal: eventSignal(e) };
}

export async function orchestration(d: ApiDeps, project: string): Promise<OrchestrationView | null> {
  const p = d.service.project(project);
  if (!p) return null;
  const now = nowOf(d);
  const ledger = d.service.ledger;
  const store = tasksOf(d);
  const [tasks, decisions, outcomes, watches, jobs, events] = await Promise.all([
    store.list(p.id), ledger.latestDecisions(p.id), ledger.outcomes(p.id), revertsOf(d).recent(p.id, 200),
    ledger.recentJobs(500), ledger.events({ project: p.id, limit: FEED_SIZE }),
  ]);
  const items: CanvasItem[] = [];
  const edges: CanvasEdge[] = [];

  const moving = tasks.filter((t) => t.state !== 'done' && t.state !== 'cancelled');
  for (const t of moving) items.push(taskItem(t, await holdOf(tasksOf(d), t.id)));

  // A task speaks for its pull request unless it only waits on it (`pr_open`, the one idle state).
  // While it waits for the person itself (stuck, a plan or tests to read) it is one thing to look
  // at, counted once; while agents work on it again (a fix round, a new review) nothing waits for
  // the person yet, and the pull request comes back to them when the round ends.
  const spokenFor = new Set(items.filter((i) => i.signal !== 'idle' && i.pr !== undefined).map((i) => i.pr));
  const busy = new Set(jobs.filter((j) => j.project === p.id && j.kind === 'gate' && (j.status === 'queued' || j.status === 'running')).map((j) => j.prNumber));
  const ctx = await autoMergeContext(d, p);
  let merged7d = 0;
  for (const o of outcomes.values()) if (o.state === 'merged' && o.mergedAt && now - Date.parse(o.mergedAt) < 7 * 24 * 60 * MIN) merged7d++;
  for (const dec of decisions) {
    const o = outcomes.get(`${p.id}#${dec.prNumber}`);
    const base = { id: `pr:${dec.prNumber}`, kind: 'pr' as const, stage: 'gate' as const, title: dec.title || `PR #${dec.prNumber}`, pr: dec.prNumber };
    if (o?.state === 'merged') {
      if (o.mergedAt && now - Date.parse(o.mergedAt) < MERGED_STAYS_MS) items.push({ ...base, signal: 'done', subtitle: 'merged', updatedAt: o.mergedAt });
      continue;
    }
    if (o?.state === 'closed' || dec.verdict === 'not_ready') continue;
    const approved = await approvedToMerge(d, p.id, dec.prNumber, dec.headSha);
    const bucket = approved ? null : prBucket(dec, ctx);
    const waits = (bucket === 'needs_you' || bucket === 'ci_failing') && !spokenFor.has(dec.prNumber);
    const signal: Signal = waits ? 'needs_person' : approved || busy.has(dec.prNumber) || bucket === 'pending' ? 'running' : 'idle';
    items.push({ ...base, signal, subtitle: `${dec.verdict.replaceAll('_', ' ')} · ${dec.finalTier} risk`, updatedAt: dec.createdAt });
  }

  for (const w of watches) {
    const signal = signalOfWatch(w.status, w.updatedAt, now);
    if (!signal) continue;
    items.push({ id: `watch:${w.pr}`, kind: 'watch', stage: 'after_merge', signal, title: w.title || `PR #${w.pr}`, subtitle: WATCH_WORDS[w.status] + (w.revertPr ? ` · revert #${w.revertPr}` : ''), pr: w.pr, updatedAt: w.updatedAt });
  }

  const ids = new Set(items.map((i) => i.id));
  for (const t of moving) if (t.prNumber && ids.has(`pr:${t.prNumber}`)) edges.push({ from: `task:${t.id}`, to: `pr:${t.prNumber}` });
  for (const w of watches) if (ids.has(`watch:${w.pr}`) && ids.has(`pr:${w.pr}`)) edges.push({ from: `pr:${w.pr}`, to: `watch:${w.pr}` });

  const agents: AgentNow[] = [];
  for (const t of moving) {
    const runs = await store.runs(t.id);
    const last = runs[runs.length - 1];
    if (!last || last.endedAt) continue;
    agents.push({
      task: t.id, num: t.num, title: t.title, role: last.role, runner: last.runner, startedAt: last.startedAt,
      steps: runs.slice(-8).map((r) => ({ role: r.role, ok: r.endedAt ? r.ok : null })),
    });
  }

  const count = (f: (i: CanvasItem) => boolean) => items.filter(f).length;
  return {
    project: p.id,
    strip: {
      planned: count((i) => i.kind === 'task' && i.stage === 'tasks'),
      building: count((i) => i.kind === 'task' && i.stage === 'building'),
      atGate: count((i) => i.kind === 'pr' && i.signal !== 'done'),
      needsYou: count((i) => i.signal === 'needs_person'),
      merged7d,
      brokeMain: count((i) => i.signal === 'broke_main'),
    },
    items, edges, agents,
    feed: events.map((e) => feedEntry(e, numbersOf(tasks))),
  };
}

const NOW_ORDER: Partial<Record<TaskState, NowKind>> = {
  plan_review: 'awaiting_approval', test_review: 'awaiting_approval', stuck: 'stuck', fixing: 'fixing', reviewing: 'reviewing', building: 'building', planning: 'planning',
};
const NOW_RANK: NowKind[] = ['awaiting_approval', 'stuck', 'fixing', 'reviewing', 'building', 'planning'];
const DAY = 86_400_000;

/** What the home page says a project did lately: active tasks, the week's merges and spend, merges per day. */
async function recentOf(d: ApiDeps, p: ProjectConfig, tasks: Task[]): Promise<Pick<ProjectSummary, 'now' | 'week' | 'daily'>> {
  // A paused task with no agent left running is not at work: it is counted with what waits for you.
  const idle = new Set<number>();
  for (const t of tasks) {
    if (t.project === p.id && d.service.tasks && (await holdOf(d.service.tasks.store, t.id)) && !(await d.service.tasks.store.runs(t.id)).some((r) => !r.endedAt)) idle.add(t.id);
  }
  const now = tasks
    .filter((t) => t.project === p.id && NOW_ORDER[t.state] && !idle.has(t.id))
    .map((t) => ({ kind: NOW_ORDER[t.state]!, taskId: t.id, num: t.num, since: t.updatedAt }))
    .sort((a, b) => NOW_RANK.indexOf(a.kind) - NOW_RANK.indexOf(b.kind) || a.taskId - b.taskId);
  const at = nowOf(d);
  const ledger = d.service.ledger;
  const merged = [...(await ledger.outcomes(p.id)).values()].filter((o) => o.state === 'merged' && o.mergedAt);
  // The factory's own record of PRs it landed, merged directly or through the merge queue.
  const byFactory = await (d.service.enforce?.state ?? new EnforceState(ledger, {})).autoMerged(p.id);
  const weekAgo = at - 7 * DAY;
  const thisWeek = merged.filter((o) => Date.parse(o.mergedAt!) >= weekAgo);
  const today = Math.floor(at / DAY);
  const first = await ledger.firstDecisionAt(p.id);
  const firstDay = first ? Math.floor(Date.parse(first) / DAY) : Infinity;
  const daily: (number | null)[] = Array.from({ length: 14 }, (_, i) => (today - 13 + i < firstDay ? null : 0));
  for (const o of merged) {
    const i = Math.floor(Date.parse(o.mergedAt!) / DAY) - (today - 13);
    if (i >= 0 && i < 14) daily[i] = (daily[i] ?? 0) + 1;
  }
  let spendUsd: number | null = null;
  if (d.spend) {
    const s = await d.spend.totalSince(new Date(weekAgo).toISOString(), p.id);
    spendUsd = s.usd === 0 && s.unpriced > 0 ? null : s.usd;
  }
  return {
    now,
    week: { merged: thisWeek.length, mergedByFactory: thisWeek.filter((o) => byFactory.has(o.prNumber)).length, spendUsd },
    daily,
  };
}

export async function projectSummaries(d: ApiDeps): Promise<ProjectSummary[]> {
  const st = d.service.enforce?.state;
  const out: ProjectSummary[] = [];
  const tasks = (await d.service.tasks?.store.list()) ?? [];
  for (const p of d.service.cfg.projects) {
    const v = (await orchestration(d, p.id))!;
    const kill = st ? await st.killed(p.id) : { on: false as const };
    const poll = d.service.pollStatus.get(p.id);
    out.push({
      ...(await recentOf(d, p, tasks)),
      ...(poll ? { lastPollAt: poll.at, lastPollOk: poll.ok } : {}),
      ...(d.service.pollSeconds > 0 ? { pollEverySec: d.service.pollSeconds } : {}),
      ...(p.linear?.team ? { linearTeam: p.linear.team } : {}),
      ...(p.board ? { board: true } : {}),
      ...(kill.on && kill.at ? { killedAt: kill.at } : {}),
      id: p.id, repo: p.repo, mode: p.mode, pipeline: Boolean(p.pipeline),
      tiersOn: st ? [...(await st.tiersOn(p.id))] : [],
      killed: kill.on,
      ...(kill.on && kill.scope ? { killScope: kill.scope } : {}),
      signals: { running: v.items.filter((i) => i.signal === 'running').length, needsYou: v.strip.needsYou, brokeMain: v.strip.brokeMain },
    });
  }
  const urgent = (s: ProjectSummary) => (s.signals.brokeMain ? 0 : s.signals.needsYou ? 1 : 2);
  return out.sort((a, b) => urgent(a) - urgent(b) || a.id.localeCompare(b.id));
}

/** What a person must know about a project's plumbing. Token presence only, never values. */
export async function healthOf(d: ApiDeps, p: ProjectConfig): Promise<ProjectHealthView> {
  const jobs = (await d.service.ledger.recentJobs(500)).filter((j) => j.project === p.id);
  return {
    poll: d.service.pollStatus.get(p.id),
    readTokenSet: appConfigured() || Boolean(process.env[p.tokenEnv]),
    writeTokenSet: p.mode === 'advisory' ? appConfigured() || Boolean(p.writeTokenEnv && process.env[p.writeTokenEnv]) : null,
    failedJobs: jobs.filter((j) => j.status === 'failed').length,
    inFlight: jobs.filter((j) => j.status === 'queued' || j.status === 'running').length,
  };
}

/** Everything the Enforcement panel shows for one project. GitHub reads are cached by the enforcer. */
/** How long the settings page waits on one GitHub read before showing the rest without it. */
const SOON_MS = 200;

export async function enforceViewOf(service: FactoryService, p: ProjectConfig, pending?: Set<SettingsPart>): Promise<EnforceView> {
  const ledger = service.ledger;
  const st = service.enforce!.state;
  const view: EnforceView = {
    p,
    settings: enforceSettings(p),
    tiers: (await graduationReport(ledger, st, p.id)).tiers,
    on: await st.tiersOn(p.id),
    killed: await st.killed(p.id),
    policyAuto: null,
    problems: null,
    dropBacks: await st.dropBacks(p.id),
    recent: (await ledger.events({ project: p.id, limit: 200 })).filter((e) => e.type.startsWith('enforce.')).slice(0, 10),
  };
  const wait = pending ? SOON_MS : undefined;
  await Promise.all([
    service.policyFor(p, wait).then(
      ({ policy }) => {
        view.policyAuto = { low: policy.autoMerge.low, medium: policy.autoMerge.medium };
      },
      (e: Error) => {
        // Otherwise the panel shows tiers without the policy ceiling; switching still checks it.
        if (e instanceof Late) pending?.add('policy');
      },
    ),
    p.mode === 'enforce'
      ? service.protectionProblemsFor(p, wait).then(
          (problems) => {
            view.problems = problems;
          },
          (e: Error) => {
            if (e instanceof Late && pending) pending.add('rules');
            else view.rulesError = e.message;
          },
        )
      : null,
  ]);
  return view;
}

const PR_FILTERS: PrFilter[] = ['open', 'needs_you', 'auto_merging', 'ci_failing', 'merged_7d', 'all'];
/** Filter names from before the redesign, so old links still open the matching view. */
const OLD_FILTERS: Record<string, PrFilter> = { needs_human: 'needs_you', would_auto_merge: 'auto_merging', blocked: 'ci_failing', pending: 'open' };
const LIVE_CI_ROWS = 30;
const WEEK_MS = 7 * 24 * 3600_000;

async function reasonsOf(d: ApiDeps, project: string) {
  try {
    return await d.service.tripwireReasons(project);
  } catch {
    return {};
  }
}

const isOpen = (o: Outcome | null) => !o || o.state === 'open';

/** Who an open PR waits on, from what the gate check would say, not the bare verdict. */
export type PrBucket = 'needs_you' | 'auto_merging' | 'ci_failing' | 'pending' | null;
export interface AutoMergeContext { mode: ProjectConfig['mode']; tiersOn: ReadonlySet<string>; killed: boolean }

/**
 * A verdict of would_auto_merge only means the repo policy allows it: the factory merges it only in
 * enforce mode, with that tier switched on and no kill switch. Otherwise a person merges it.
 */
export function prBucket(dec: Pick<StoredDecision, 'verdict' | 'finalTier'>, ctx: AutoMergeContext): PrBucket {
  if (dec.verdict === 'needs_human') return 'needs_you';
  if (dec.verdict === 'blocked') return 'ci_failing';
  if (dec.verdict === 'pending') return 'pending';
  if (dec.verdict === 'would_auto_merge') return ctx.mode === 'enforce' && !ctx.killed && ctx.tiersOn.has(dec.finalTier) ? 'auto_merging' : 'needs_you';
  return null;
}

/**
 * Whether an open PR will merge with no person: the tier is switched on, and the posted check is not
 * holding it for someone (a path owner's approval, a change request, broken branch rules).
 */
export function mergesAlone(dec: Pick<StoredDecision, 'verdict' | 'finalTier' | 'headSha'>, ctx: AutoMergeContext, report: { headSha: string; verdict: string } | null): boolean {
  if (prBucket(dec, ctx) !== 'auto_merging') return false;
  if (!report || report.headSha !== dec.headSha) return true;
  const [state, , title] = report.verdict.split('|');
  return state !== 'pending' || title.startsWith('waiting for CI');
}

export async function autoMergeContext(d: ApiDeps, p: ProjectConfig): Promise<AutoMergeContext> {
  const st = d.service.enforce?.state;
  return { mode: p.mode, tiersOn: st ? await st.tiersOn(p.id) : new Set<string>(), killed: st ? (await st.killed(p.id)).on : false };
}

/** The CI light for a PR: live checks for open PRs, else what the recorded verdict says, else unknown. */
/** An enforced project with no CI listed: nothing but a person's approval passes its PRs. */
const noCiListed = (p: ProjectConfig) => p.mode === 'enforce' && !enforceSettings(p).ciChecks.length;

function ciFrom(runs: { state: string }[] | null, verdict: string): { ci: CiState; ciLive: boolean } {
  if (runs && runs.length === 0) return { ci: null, ciLive: true };
  if (runs && runs.length) {
    if (runs.some((r) => r.state === 'failure')) return { ci: 'failing', ciLive: true };
    if (runs.some((r) => r.state === 'pending')) return { ci: 'running', ciLive: true };
    return { ci: 'passing', ciLive: true };
  }
  if (verdict === 'blocked') return { ci: 'failing', ciLive: false };
  if (verdict === 'pending') return { ci: 'running', ciLive: false };
  return { ci: null, ciLive: false };
}

/**
 * The id behind a task's address. An address saved before tasks had numbers holds the id, so when
 * the project has no task with that number, its task with that id answers.
 */
export async function taskAt(d: ApiDeps, project: string, num: number): Promise<{ id: number } | null> {
  if (!d.service.tasks) return null;
  const store = tasksOf(d);
  const task = (await store.byNumber(project, num)) ?? (await store.get(num));
  return task && task.project === project ? { id: task.id } : null;
}

export async function prList(d: ApiDeps, project: string, filter: string, actor: string | null = null): Promise<PrListView | null> {
  const p = d.service.project(project);
  if (!p) return null;
  const f: PrFilter = (PR_FILTERS as string[]).includes(filter) ? (filter as PrFilter) : (OLD_FILTERS[filter] ?? 'open');
  const decisions = await d.service.ledger.latestDecisions(p.id);
  const outcomes = await d.service.ledger.outcomes(p.id);
  const outcomeOf = (dec: StoredDecision): Outcome | null => outcomes.get(`${p.id}#${dec.prNumber}`) ?? null;
  const now = nowOf(d);
  const ctx = await autoMergeContext(d, p);
  const approved = new Set<number>();
  for (const dec of decisions) if (isOpen(outcomeOf(dec)) && (await approvedToMerge(d, p.id, dec.prNumber, dec.headSha))) approved.add(dec.prNumber);
  const matches = (dec: StoredDecision, o: Outcome | null, key: PrFilter): boolean => {
    if (key === 'all') return true;
    if (key === 'merged_7d') return o?.state === 'merged' && Boolean(o.mergedAt) && now - Date.parse(o.mergedAt!) <= WEEK_MS;
    if (!isOpen(o)) return false;
    return key === 'open' || (!approved.has(dec.prNumber) && prBucket(dec, ctx) === key);
  };
  const counts = Object.fromEntries(PR_FILTERS.map((k) => [k, decisions.filter((dec) => matches(dec, outcomeOf(dec), k)).length])) as Record<PrFilter, number>;
  const policy = await reasonsOf(d, p.id);
  const taskOfPr = new Map<number, Task>();
  for (const t of await tasksOf(d).list(p.id)) if (t.prNumber && !taskOfPr.has(t.prNumber)) taskOfPr.set(t.prNumber, t);
  const picked = decisions.filter((dec) => matches(dec, outcomeOf(dec), f));
  let live = 0;
  const rows: PrRow[] = await Promise.all(
    picked.map(async (dec) => {
      const outcome = outcomeOf(dec);
      const readLive = isOpen(outcome) && live++ < LIVE_CI_ROWS;
      const runs = readLive ? await d.service.checkRunsFor(p.id, dec.headSha, { pr: dec.prNumber }) : null;
      const alone = mergesAlone(dec, await autoMergeContext(d, p), await d.service.ledger.getReport(p.id, dec.prNumber, 'enforce'));
      return { decision: dec, outcome, reasons: parseReasons(dec, policy), taskId: taskOfPr.get(dec.prNumber)?.id ?? null, taskNum: taskOfPr.get(dec.prNumber)?.num ?? null, mergesAlone: alone, approved: approved.has(dec.prNumber), ...ciFrom(runs, dec.verdict), ciUnlisted: noCiListed(p) };
    }),
  );
  return { project: p.id, filter: f, counts, rows, report: buildReport(p.id, decisions, outcomes), health: await healthOf(d, p), mergeBlocked: await mergeBlocked(d.service, p, actor) };
}

export async function prDetail(d: ApiDeps, project: string, pr: number, actor: string | null = null): Promise<PrDetail | null> {
  const p = d.service.project(project);
  if (!p) return null;
  const ledger = d.service.ledger;
  const history = await ledger.decisionHistory(p.id, pr);
  if (!history.length) return null;
  const facts = await ledger.decisionFacts(history[0].id);
  const task = (await tasksOf(d).list(p.id)).find((t) => t.prNumber === pr);
  const outcome = (await ledger.outcomes(p.id)).get(`${p.id}#${pr}`) ?? null;
  const runs = isOpen(outcome) ? await d.service.checkRunsFor(p.id, history[0].headSha, { pr }) : null;
  const ci = ciFrom(runs, history[0].verdict);
  const failing = ci.ci === 'failing' && isOpen(outcome) ? await d.service.failingChecksFor(p.id, history[0].headSha, pr) : null;
  return {
    project: p.id,
    repo: p.repo,
    history,
    reasons: parseReasons(history[0], await reasonsOf(d, p.id)),
    taskId: task?.id ?? null,
    taskNum: task?.num ?? null,
    files: facts?.files ?? [],
    outcome,
    ...ci,
    ciUnlisted: noCiListed(p),
    report: await ledger.getReport(p.id, pr, p.advisoryChannel),
    inFlight: (await ledger.recentJobs(500)).some((j) => j.project === p.id && j.prNumber === pr && (j.status === 'queued' || j.status === 'running')),
    watch: await revertsOf(d).get(p.id, pr),
    mergeBlocked: await mergeBlocked(d.service, p, actor),
    approvedBy: await approvedBy(d, p.id, pr, history[0].headSha),
    failing,
    refused: await refusedMerge(d, p.id, pr, history[0].headSha),
    mergesAlone: mergesAlone(history[0], await autoMergeContext(d, p), await ledger.getReport(p.id, pr, 'enforce')),
    branch: await branchViewOf(d, p, pr, facts, actor),
  };
}

async function branchViewOf(d: ApiDeps, p: ProjectConfig, pr: number, facts: PullRequestFacts | null, actor: string | null): Promise<BranchView> {
  const state = d.service.branchState;
  const choice = await branchChoice(state, p.id, pr);
  const result = await branchResult(state, p.id, pr);
  // PRs judged before Masna stored branch names: ask GitHub (unless a result already names the branch).
  const live = !facts?.headRef && !result?.branch ? await d.service.prBranchName(p, pr) : null;
  return {
    name: facts?.headRef ?? result?.branch ?? live?.name ?? null,
    fromFork: facts?.headRef ? Boolean(facts.headRepo && facts.headRepo.toLowerCase() !== p.repo.toLowerCase()) : Boolean(live?.fromFork),
    projectDeletes: Boolean(p.deleteBranch),
    choice,
    willDelete: deletesAfterMerge(p, choice),
    result,
    canChange: branchBlocked(d.service, actor) === null,
    locked: await branchChoiceLocked(d.service, p.id, pr),
  };
}

async function refusedMerge(d: ApiDeps, project: string, pr: number, head: string): Promise<{ message: string; retrying: boolean } | null> {
  const r = await d.service.enforce?.state.refusal(project, pr);
  return r && r.sha === head ? { message: r.message, retrying: r.retrying } : null;
}

async function approvedBy(d: ApiDeps, project: string, pr: number, head: string): Promise<string | null> {
  const a = await d.service.enforce?.state.approval(project, pr);
  return a && a.sha === head ? a.by : null;
}

/** Approved at this head and not given up on: it is on its way in, so it waits for nobody. */
export async function approvedToMerge(d: ApiDeps, project: string, pr: number, head: string): Promise<boolean> {
  if (!(await approvedBy(d, project, pr, head))) return false;
  const refused = await refusedMerge(d, project, pr, head);
  return !refused || refused.retrying;
}

export async function taskDetail(d: ApiDeps, id: number, actor: string | null): Promise<TaskDetail | null> {
  const store = tasksOf(d);
  const task = await store.get(id);
  if (!task) return null;
  const ledger = d.service.ledger;
  const project = d.service.project(task.project);
  const [runs, events, need, decisions, proof, wf] = await Promise.all([
    store.runs(task.id).then(settleRuns),
    ledger.taskEvents(task.project, task.id),
    task.state === 'plan_review' && d.service.tasks ? approversShown(d, task) : Promise.resolve(null),
    task.prNumber ? ledger.latestDecisions(task.project) : Promise.resolve([] as StoredDecision[]),
    new ProofStore(ledger.db).latest(task.id),
    store.workflow(task.id),
  ]);
  const team = d.service.cfg.deployment === 'team';
  const approveNote = team
    ? `Approve ${isBoardCard(task.linearId) ? 'by moving the board card to Approved' : 'on the Linear issue'}: the team dashboard cannot tell who you are yet.`
    : actor
      ? `You are signed in to this Masna as ${actor}.`
      : 'Set MASNA_USER to your email to approve here.';
  const decision = decisions.find((x) => x.prNumber === task.prNumber) ?? null;
  const linearPending =
    (project?.linear || project?.board) && task.source === 'dashboard' && !task.linearId && task.state !== 'done' && task.state !== 'cancelled'
      ? ((await store.getCursor((project.board ? boardErrorKey : linkErrorKey)(task.id))) ?? '')
      : undefined;
  const priced = runs.filter((r) => typeof r.usage?.costUsd === 'number');
  const watch = task.prNumber ? await revertsOf(d).get(task.project, task.prNumber) : null;
  const tests = d.service.tasks ? await d.service.tasks.pipeline.testView(task.id) : null;
  const overlaps = task.state === 'plan_review' ? overlapsOf(task, await store.list(task.project)) : [];
  // Each finding with the name a request uses for it, and whether the person set it aside.
  const dismissed = new Map<string, Dismissed>(((JSON.parse((await store.getCursor(dismissedKey(task.id))) || '[]')) as Dismissed[]).map((x) => [x.key, x]));
  const findings = (await store.allFindings(task)).map((f) => {
    const key = findingKey(f);
    const gone = dismissed.get(key);
    return { ...f, key, ...(gone ? { dismissed: { by: gone.by, at: gone.at } } : {}) };
  });
  // Asking needs one known person, as approving does; what the task's own state forbids is said first.
  const unknown = team ? 'The team dashboard cannot tell who you are yet, so it cannot take this from you.' : actor ? null : 'Set MASNA_USER to your email to ask here.';
  const off = 'Tasks are turned off in this Masna.';
  const may = d.service.tasks ? await d.service.tasks.pipeline.asksFor(task) : { fix: off, dismiss: off, hint: off, accept: off, moreRounds: null };
  const held = await holdOf(store, task.id);
  const waitsFor = task.state === 'approved' && project && !held ? await waitFor(store, project, task) : null;
  const steps: ManualStep[] = JSON.parse((await store.getCursor(manualStepsKey(task.id))) || '[]');
  const log: FindingLog = JSON.parse((await store.getCursor(findingLogKey(task.id))) || '{"rounds":[],"items":[]}');
  const findingRounds = log.rounds.length < 2 ? [] : log.rounds.map(({ n }) => ({
    n,
    findings: log.items.filter((i) => i.raised === n).map((i) => {
      const key = findingKey(i.finding);
      const status = i.status === 'open' && dismissed.has(key) ? ('dismissed' as const) : i.status;
      return { ...i.finding, key, status, ...(i.closed !== undefined ? { closed: i.closed } : {}), ...(i.by === 'check' ? { check: true } : {}) };
    }),
  }));
  const unpushed = task.prNumber || ['new', 'planning', 'plan_review', 'done', 'cancelled'].includes(task.state) ? null : parseSnapshot(await store.getCursor(diffSnapshotKey(task.id)));
  const earlierPlans = parseEarlierPlans(await store.getCursor(earlierPlansKey(task.id)));
  return {
    ...(overlaps.length ? { overlaps } : {}),
    ...(waitsFor ? { waitsFor } : {}),
    ...(earlierPlans.length ? { earlierPlans } : {}),
    ...(findingRounds.length ? { findingRounds } : {}),
    ...(unpushed?.patch ? { unpushed: unpushed.at } : {}),
    task: { ...task, findings, ...(held ? { held: heldView(held) } : {}) },
    asks: { fix: may.fix ?? unknown, dismiss: may.dismiss ?? unknown, hint: may.hint ?? unknown, accept: may.accept ?? unknown, ...(may.note === null ? { note: unknown } : {}), moreRounds: may.moreRounds },
    history: buildHistory(task, events, runs, actor, held, waitsFor),
    pr: await taskPr(d, task, decision),
    ...(priced.length ? { costUsd: priced.reduce((a, r) => a + (r.usage!.costUsd as number), 0) } : {}),
    elapsedMs: elapsedOf(task, nowOf(d)),
    watch: watch ? { status: watch.status, ...(watch.revertPr ? { revertPr: watch.revertPr } : {}) } : null,
    project: project ? { id: project.id, repo: project.repo } : null,
    runs,
    events: events.map((e) => feedEntry(e, numbersOf([task]))),
    decision,
    need,
    canApproveHere: !team && Boolean(actor),
    approveNote,
    ...(linearPending !== undefined ? { linearPending, ...(project?.board ? { pendingBoard: true } : {}) } : {}),
    proof,
    ...(tests ? { tests } : {}),
    workflow: taskWorkflowView(wf),
    ...(steps.length ? { steps: steps.map(({ contents, before, ...s }) => s) } : {}),
  };
}

/**
 * Who the page says may approve a task's plan, from the policy last read: the page does not wait for
 * GitHub to show a plan. Approving reads the policy again (`Pipeline.approve`), so that rule decides.
 */
async function approversShown(d: ApiDeps, task: Task): Promise<TaskDetail['need']> {
  const p = d.service.project(task.project);
  if (!p) return { error: `project ${task.project} is no longer configured` };
  try {
    return requiredApprovers((await d.service.policyFor(p)).policy, task.planFiles);
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const taskWorkflowView = (wf: { preset: PresetName; settings: WorkflowSettings }): TaskWorkflowView => ({
  preset: wf.preset,
  name: PRESET_INFO[wf.preset]?.name ?? wf.preset,
  settings: wf.settings,
});

const FINISHED: TaskState[] = ['done', 'cancelled'];

/** How long a task has run: to its last change once finished, to now otherwise. */
function elapsedOf(t: Task, now: number): number {
  const end = FINISHED.includes(t.state) ? Date.parse(t.updatedAt) : now;
  return Math.max(0, end - Date.parse(t.createdAt));
}

/**
 * Which of a project's PRs were merged, and by whom. A PR counts as merged only on evidence: a merged outcome,
 * GitHub closing its task as merged, or the factory's own merge record. A task a person marked done with its
 * PR still open or closed is not a merge.
 */
async function mergesOf(d: ApiDeps, project: string): Promise<{ merged: (pr: number) => boolean; by: (t: Task) => 'factory' | 'person' | undefined }> {
  const ledger = d.service.ledger;
  const [auto, outcomes, github] = await Promise.all([
    (d.service.enforce?.state ?? new EnforceState(ledger, {})).autoMerged(project),
    ledger.outcomes(project),
    ledger.githubMergedTaskPrs(project),
  ]);
  const merged = (pr: number) => auto.has(pr) || github.has(pr) || outcomes.get(`${project}#${pr}`)?.state === 'merged';
  return { merged, by: (t) => (t.state === 'done' && t.prNumber && merged(t.prNumber) ? (auto.has(t.prNumber) ? 'factory' : 'person') : undefined) };
}

async function taskPr(d: ApiDeps, task: Task, decision: StoredDecision | null): Promise<TaskPr | null> {
  if (!task.prNumber) return null;
  const ledger = d.service.ledger;
  const outcome = [...(await ledger.outcomes(task.project)).values()].find((o) => o.prNumber === task.prNumber);
  const facts = decision ? await ledger.decisionFacts(decision.id) : null;
  const merges = await mergesOf(d, task.project);
  const state: TaskPr['state'] = merges.merged(task.prNumber) ? 'merged' : outcome?.state === 'closed' ? 'closed' : 'open';
  const live = decision ? await d.service.checkRunsFor(task.project, decision.headSha, { pr: task.prNumber, finished: state !== 'open' }) : null;
  const by = merges.by({ ...task, state: 'done' });
  const p = d.service.project(task.project);
  let waiting: TaskPr['waiting'] = null;
  if (state === 'open' && decision && p) {
    const ctx = await autoMergeContext(d, p);
    waiting = prBucket(decision, ctx);
    // Approved here: the factory merges it next. Held by the posted check: it is yours after all.
    if (await approvedToMerge(d, p.id, task.prNumber, decision.headSha)) waiting = 'approved';
    else if (waiting === 'auto_merging' && !mergesAlone(decision, ctx, await ledger.getReport(p.id, task.prNumber, 'enforce'))) waiting = 'needs_you';
  }
  return {
    number: task.prNumber,
    url: task.prUrl && /^https?:\/\//i.test(task.prUrl) ? task.prUrl : null,
    state,
    ...(state === 'merged' && by ? { mergedBy: by } : {}),
    checks: live ?? [],
    checksLive: live !== null,
    combined: facts?.checks ?? 'none',
    gate: decision ? { tier: decision.finalTier, verdict: decision.verdict } : null,
    waiting,
    files: (facts?.files ?? []).map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions })),
  };
}

/** The labelled Linear issues a project leaves alone because they are not yours, or null for no such project. */
export async function skippedView(d: ApiDeps, id: string): Promise<SkippedView | null> {
  const p = d.service.project(id);
  if (!p) return null;
  const store = d.service.tasks?.store;
  if (!store || !p.pipeline || !p.linear || p.linear.issues === 'all') return { issues: [] };
  let found: SkippedIssue[] = [];
  try {
    found = JSON.parse((await store.getCursor(skippedKey(id))) || '[]');
  } catch {
    // written again on the next poll
  }
  return { issues: found.map(({ key, title, url }) => ({ key, title, url })) };
}

/** Tasks as the tasks list shows them, for one project or all. */
export async function taskRows(d: ApiDeps, project?: string): Promise<TaskRow[]> {
  const store = d.service.tasks?.store;
  if (!store) return [];
  const tasks = await store.list(project);
  const now = nowOf(d);
  const byProject = new Map<string, (t: Task) => 'factory' | 'person' | undefined>();
  for (const id of new Set(tasks.map((t) => t.project))) byProject.set(id, (await mergesOf(d, id)).by);
  const reverts = revertsOf(d);
  // The newest judgement of each pull request, for the size of the change it saw.
  const judged = new Map<string, StoredDecision>();
  if (tasks.some((t) => t.prNumber)) for (const dec of await d.service.ledger.latestDecisions(project)) judged.set(`${dec.project}#${dec.prNumber}`, dec);
  const out: TaskRow[] = [];
  for (const t of tasks) {
    const runs = await store.runs(t.id);
    const priced = runs.filter((r) => typeof r.usage?.costUsd === 'number');
    const by = byProject.get(t.project)!(t);
    const w = by && t.prNumber ? await reverts.get(t.project, t.prNumber) : null;
    const wf = await store.workflow(t.id);
    const last = runs.at(-1);
    const agentMs = agentTimeOf(runs, now);
    const dec = t.prNumber ? judged.get(`${t.project}#${t.prNumber}`) : undefined;
    const files = dec ? (await d.service.ledger.decisionFacts(dec.id))?.files : undefined;
    // What to read of it, from the same record (no diff is fetched for a list). Only while it is open: a finished task's row does not show it.
    const p = files?.length && !FINISHED.includes(t.state) ? d.service.project(t.project) : undefined;
    const split = p && files && dec ? splitReading(await readingInput(d, p, files, dec, t)).split : null;
    const held = await holdOf(store, t.id);
    out.push({
      ...t,
      ...(held ? { held: heldView(held) } : {}),
      ...(by ? { mergedBy: by } : {}),
      ...(priced.length ? { costUsd: priced.reduce((a, r) => a + (r.usage!.costUsd as number), 0) } : {}),
      elapsedMs: elapsedOf(t, now),
      watch: w ? { status: w.status } : null,
      workflow: taskWorkflowView(wf),
      ...(last && !last.endedAt && last.runner in AGENT_NAME ? { liveRun: last.id } : {}),
      ...(agentMs === null ? {} : { agentMs }),
      ...(files?.length ? { changes: { files: files.length, additions: files.reduce((n, f) => n + f.additions, 0), deletions: files.reduce((n, f) => n + f.deletions, 0) } } : {}),
      ...(split ? { read: { lines: split.read.lines, covered: split.covered.lines, total: split.total.lines } } : {}),
    });
  }
  return out;
}

/** The steps an agent does; installs, test runs, CI and screenshots are Masna's own checks. */
const AGENT_STEPS = new Set<AgentRun['role']>(['plan', 'tests', 'build', 'review', 'challenge', 'fix']);

/**
 * How long agents worked on a task: each agent run from its start to its end, or to now while it
 * still runs. A run that was cut off (Masna stopped in the middle of it) has no known length and
 * counts as nothing. Null when no agent ran.
 */
export function agentTimeOf(runs: AgentRun[], nowMs: number): number | null {
  let ms = 0;
  let any = false;
  for (const r of runs) {
    if (!AGENT_STEPS.has(r.role)) continue;
    any = true;
    if (r.stopped) continue;
    const one = (r.endedAt ? Date.parse(r.endedAt) : nowMs) - Date.parse(r.startedAt);
    if (Number.isFinite(one) && one > 0) ms += one;
  }
  return any ? ms : null;
}

/** One agent run and what it has done since byte `after` of its log. */
export async function runFeed(d: ApiDeps, taskId: number, runId: number, after: number): Promise<RunFeed | null> {
  const store = tasksOf(d);
  const task = await store.get(taskId);
  if (!task) return null;
  const run = settleRuns(await store.runs(task.id)).find((r) => r.id === runId);
  if (!run || !(run.runner in AGENT_NAME)) return null;
  const project = d.service.project(task.project);
  const file = runEventsFile(path.join(projectWorkspace(d.service.cfg, task.project), 'tasks', String(task.id), 'runs'), run.id);
  const read = readRunEvents(file, after);
  const full = read === null && run.endedAt && run.transcriptPath ? loggedResult(run.transcriptPath) : null;
  const u = run.usage;
  const tokens = (u?.inputTokens ?? 0) + (u?.outputTokens ?? 0);
  return {
    run: {
      id: run.id, role: run.role, runner: run.runner, startedAt: run.startedAt, endedAt: run.endedAt, ok: run.ok, summary: full ?? run.summary, logPath: run.transcriptPath,
      ...(typeof u?.costUsd === 'number' ? { costUsd: u.costUsd } : {}), ...(tokens ? { tokens } : {}), ...(u?.model ? { model: u.model } : {}),
    },
    recorded: read !== null,
    events: read?.events ?? [],
    next: read?.next ?? 0,
    timeLimitMinutes: project ? agentSettings(project).timeoutMinutes : null,
    containerCpus: containerLimits.cpus,
    containerMemoryGb: containerLimits.memoryGb,
  };
}

export function enforceJson(v: EnforceView): EnforceViewJson {
  const { p: _p, on, ...rest } = v;
  return { ...rest, on: [...on] };
}

/** The key Linear would be switched on with: this project's, else one already saved for Linear. Never its value. */
function linearKeyOf(d: ApiDeps, p: ProjectConfig): SettingsView['linearKey'] {
  const env = d.env ?? process.env;
  const names = p.linear ? [p.linear.apiKeyEnv] : ['LINEAR_API_KEY', ...d.service.cfg.projects.flatMap((x) => (x.linear ? [x.linear.apiKeyEnv] : []))];
  const saved = names.find((name) => env[name]);
  return { env: saved ?? names[0], set: Boolean(saved) };
}

export async function settingsView(d: ApiDeps, project: string): Promise<SettingsView | null> {
  const p = d.service.project(project);
  if (!p) return null;
  const enforced = Boolean(d.service.enforce && (p.mode === 'enforce' || p.enforce));
  // What GitHub has to say is asked for side by side, and the page does not wait long for any of it.
  const pending = new Set<SettingsPart>();
  const [enforce, repoDeletesBranches, github, defaultBranch] = await Promise.all([
    enforced ? enforceViewOf(d.service, p, pending) : null,
    d.service.repoDeletesBranches(p, SOON_MS, () => pending.add('autoDelete')),
    identityOf(d.service, p, SOON_MS, () => pending.add('github')),
    d.service.repoDefaultBranch(p, SOON_MS, () => pending.add('defaultBranch')),
  ]);
  return {
    pending: [...pending],
    project: p.id,
    repo: p.repo,
    mode: p.mode,
    tokenEnv: p.tokenEnv,
    writeTokenEnv: p.writeTokenEnv ?? null,
    health: await healthOf(d, p),
    enforce: enforce ? enforceJson(enforce) : null,
    graduation: d.service.enforce ? await graduationReport(d.service.ledger, d.service.enforce.state, p.id) : null,
    reverts: await revertsOf(d).recent(p.id, 10),
    config: editableOf(p),
    defaults: detectedFor(d, p)?.defaults ?? {},
    repoDeletesBranches,
    defaultBranch,
    prScope: { scope: prScope(d.service.cfg, p), login: yourLogin(d.service.cfg, p), bot: d.service.cfg.githubApp?.slug ? `${d.service.cfg.githubApp.slug}[bot]` : null },
    github,
    linearKey: linearKeyOf(d, p),
    stacks: STACK_NAMES.map((name) => ({ name, tools: STACKS[name].tools, base: STACKS[name].base })),
  };
}

/** githubIdentityOf as the dashboard shows it: the last answer, while GitHub is asked again. */
export async function identityOf(service: FactoryService, p: ProjectConfig, waitMs = service.viewTimeoutMs, late?: () => void): Promise<GitHubIdentityView> {
  if (!appConfigured()) return githubIdentityOf(p);
  const r = await service.kept.get(`identity:${p.repo}`, () => githubIdentityOf(p), { freshMs: 60_000, waitMs, about: { project: p.id } });
  if ('value' in r) return r.value;
  if (r.error instanceof Late) late?.();
  return { via: 'app', bot: null, installed: null, installUrl: null, error: r.error instanceof Late ? null : r.error.message.slice(0, 200) };
}

/** Whether the factory acts as its App on this repo; never a token value. */
export async function githubIdentityOf(p: ProjectConfig): Promise<GitHubIdentityView> {
  const tokens = appConfigured() ? appTokens(p.apiUrl) : null;
  if (!tokens) return { via: 'tokens', bot: null, installed: null, installUrl: null, error: null };
  const view: GitHubIdentityView = { via: 'app', bot: null, installed: null, installUrl: null, error: null };
  try {
    view.bot = `${await tokens.slug()}[bot]`;
    view.installUrl = await tokens.installUrl();
    await tokens.token(p.repo);
    view.installed = true;
  } catch (e) {
    const m = (e as Error).message;
    if (/not installed/.test(m)) view.installed = false;
    else view.error = m.slice(0, 200);
  }
  return view;
}

export async function spendView(d: ApiDeps, project?: string): Promise<SpendView> {
  const month = currentMonth(new Date(nowOf(d)));
  return { project: project ?? null, month, summary: await d.spend.summary(month, project) };
}

/** The newest events a ledger answer may hold when the page asks for more than the usual 100. */
const LEDGER_MAX = 1000;

export async function ledgerView(d: ApiDeps, project?: string, want: { task?: number; pr?: number; limit?: number } = {}): Promise<LedgerView> {
  const ledger = d.service.ledger;
  let filter: LedgerView['filter'] = null;
  let filterError: string | undefined;
  if (want.task !== undefined) filter = { task: want.task };
  else if (want.pr !== undefined) {
    if (project) filter = { pr: want.pr };
    else filterError = 'Pick a project to filter by PR.';
  }
  const [events, jobs, jobCounts, verify] = await Promise.all([
    ledger.events({ project, limit: filter ? 500 : Math.min(LEDGER_MAX, Math.max(1, want.limit ?? 100)), ...(filter ?? {}) }),
    ledger.recentJobs(50),
    ledger.jobCounts(),
    ledger.verify(),
  ]);
  return {
    project: project ?? null,
    filter,
    ...(filterError ? { filterError } : {}),
    events,
    taskNums: Object.fromEntries(numbersOf(await tasksOf(d).list())),
    jobs: project ? jobs.filter((j) => j.project === project) : jobs,
    jobCounts,
    activity: project ? d.service.activity.filter((a) => a.project === project) : d.service.activity,
    verify,
  };
}

export type { MergeWatch };
