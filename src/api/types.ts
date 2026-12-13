// JSON shapes of the dashboard API. The Next.js app imports these through a path alias,
// so a change here breaks the build on both sides. Type-only imports keep this file free of runtime code.

import type { ProjectConfig } from '../config.ts';
import type { SpendSummary } from '../cost/spend.ts';
import type { DropBack, KillState, AutoTier } from '../enforce/state.ts';
import type { Job, LedgerEvent, Outcome, Report, StoredDecision } from '../ledger.ts';
import type { ProjectReport, TierStats } from '../outcomes.ts';
import type { Proof } from '../proof/store.ts';
import type { MergeWatch, WatchStatus } from '../revert/store.ts';
import type { AgentRole, AgentRun, Task, TaskState } from '../tasks/types.ts';
import type { ActivityEntry, ChangedFile, ChecksState, PollStatus } from '../types.ts';

export type { AgentRole, AutoTier, MergeWatch, Task, TaskState };

/** What a box on the canvas means: teal, amber, coral, green, or plain. */
export type Signal = 'running' | 'needs_person' | 'broke_main' | 'done' | 'idle';
export type Stage = 'tasks' | 'building' | 'gate' | 'after_merge';

export interface CanvasItem {
  /** `task:<id>`, `pr:<n>` or `watch:<n>`. */
  id: string;
  kind: 'task' | 'pr' | 'watch';
  stage: Stage;
  signal: Signal;
  title: string;
  subtitle: string;
  pr?: number;
  task?: number;
  updatedAt: string;
}

export interface CanvasEdge {
  from: string;
  to: string;
}

export interface StripCounts {
  planned: number;
  building: number;
  atGate: number;
  needsYou: number;
  merged7d: number;
  brokeMain: number;
}

export interface FeedEntry {
  seq: number;
  ts: string;
  project: string;
  type: string;
  text: string;
  pr?: number;
  task?: number;
  signal: Signal;
}

export interface AgentNow {
  task: number;
  title: string;
  role: AgentRole;
  runner: string;
  startedAt: string;
  steps: { role: AgentRole; ok: boolean | null }[];
}

export interface OrchestrationView {
  project: string;
  strip: StripCounts;
  items: CanvasItem[];
  edges: CanvasEdge[];
  agents: AgentNow[];
  feed: FeedEntry[];
}

export interface ProjectSummary {
  id: string;
  repo: string;
  mode: ProjectConfig['mode'];
  pipeline: boolean;
  tiersOn: AutoTier[];
  killed: boolean;
  /** Why it is stopped: this project, all projects, or the FACTORY_KILL_SWITCH env var. */
  killScope?: 'project' | 'global' | 'env';
  signals: { running: number; needsYou: number; brokeMain: number };
  /** Active tasks, most urgent first. */
  now: { kind: NowKind; taskId: number; since: string }[];
  /** Last 7 days. Merges count only PRs the factory judged; spend is null when no price is known. */
  week: { merged: number; mergedByFactory: number; spendUsd: number | null };
  /** Merges per UTC day for the last 14 days, oldest first; null before the factory judged a PR here. */
  daily: (number | null)[];
  lastPollAt?: string;
  /** False when the last GitHub check failed. */
  lastPollOk?: boolean;
  /** How often GitHub is polled, when polling is on. */
  pollEverySec?: number;
  linearTeam?: string;
  killedAt?: string;
}

export type NowKind = 'awaiting_approval' | 'stuck' | 'fixing' | 'reviewing' | 'building' | 'planning';

export interface ProjectHealthView {
  poll?: PollStatus;
  readTokenSet: boolean;
  writeTokenSet: boolean | null;
  failedJobs: number;
  inFlight: number;
}

export interface PrRow {
  decision: StoredDecision;
  outcome: Outcome | null;
}

export interface PrListView {
  project: string;
  filter: string;
  rows: PrRow[];
  report: ProjectReport;
  health: ProjectHealthView;
}

export interface PrDetail {
  project: string;
  repo: string;
  history: StoredDecision[];
  files: ChangedFile[];
  outcome: Outcome | null;
  report: Report | null;
  inFlight: boolean;
  watch: MergeWatch | null;
}

export type { WatchStatus };

/** The eight stages every task moves through. */
export type StageId = 'request' | 'plan' | 'approve' | 'build' | 'review' | 'pr' | 'merge' | 'watch';

/** One line of a task's timeline. */
export interface HistoryStep {
  at: string;
  stage: StageId;
  kind: 'done' | 'now' | 'needs' | 'stuck' | 'info';
  actor: string;
  text: string;
  links: { label: string; href: string }[];
  /** Where the agent's log is kept on the factory machine (no endpoint serves it). */
  logPath?: string;
}

export type CheckState = 'success' | 'failure' | 'pending' | 'neutral';

/** The task's pull request as the side panel shows it. */
export interface TaskPr {
  number: number;
  url: string | null;
  state: 'open' | 'merged' | 'closed';
  mergedBy?: 'factory' | 'person';
  checks: { name: string; state: CheckState }[];
  /** False when GitHub could not be read: `checks` is empty and `combined` is the last stored result. */
  checksLive: boolean;
  combined: ChecksState;
  gate: { tier: string; verdict: string } | null;
  files: { path: string; additions: number; deletions: number }[];
}

/** A task as the tasks list shows it. */
export type TaskRow = Task & { mergedBy?: 'factory' | 'person'; costUsd?: number; elapsedMs: number; watch: { status: WatchStatus } | null };

export interface TaskDetail {
  task: Task;
  /** Newest first. */
  history: HistoryStep[];
  pr: TaskPr | null;
  /** Sum of priced agent runs; absent when no run was priced. */
  costUsd?: number;
  elapsedMs: number;
  watch: { status: WatchStatus; revertPr?: number } | null;
  project: { id: string; repo: string } | null;
  runs: AgentRun[];
  /** This task's events, newest first, worded like the feed. */
  events: FeedEntry[];
  decision: StoredDecision | null;
  need: string[] | null | { error: string };
  canApproveHere: boolean;
  approveNote: string;
  proof: Proof | null;
}

export interface EnforceViewJson {
  settings: unknown;
  tiers: TierStats[];
  on: string[];
  killed: KillState;
  policyAuto: Record<'low' | 'medium', 'auto' | 'human'> | null;
  problems: string[] | null;
  rulesError?: string;
  dropBacks: DropBack[];
  recent: LedgerEvent[];
}

export interface SettingsView {
  project: string;
  repo: string;
  mode: ProjectConfig['mode'];
  /** Names of the env vars holding this project's tokens (never their values). */
  tokenEnv: string;
  writeTokenEnv: string | null;
  health: ProjectHealthView;
  enforce: EnforceViewJson | null;
  graduation: ProjectReport | null;
  reverts: MergeWatch[];
}

export interface SpendView {
  project: string | null;
  month: string;
  summary: SpendSummary;
}

export interface LedgerView {
  project: string | null;
  events: LedgerEvent[];
  jobs: Job[];
  jobCounts: Record<string, number>;
  activity: ActivityEntry[];
  verify: { ok: boolean; events: number; brokenAt?: number };
}

export interface SessionView {
  authed: boolean;
  passwordSet: boolean;
  deployment: 'individual' | 'team';
  actor: string | null;
  csrf: string;
  can: { killOn: boolean; killOff: boolean; tiers: boolean; approve: boolean; tasks: boolean; recheck: boolean };
}

export interface ActionResult {
  ok: boolean;
  status: number;
  error?: string;
  /** Short heading for the HTML message page. */
  title?: string;
  id?: number;
}

/** A "something changed" nudge on the live stream; the app refetches what it shows. */
export interface LiveEvent {
  type: string;
  project: string | null;
  pr?: number;
  task?: number;
}
