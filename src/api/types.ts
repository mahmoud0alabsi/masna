import type { ManualStep } from '../tasks/manual-steps.ts';
import type { Policy, Tripwire } from '../policy.ts';
import type { AgentDefaults, AgentKind } from '../agents/kinds.ts';
import type { ReviewLensRules } from '../policy.ts';
import type { Overlap } from '../tasks/overlap.ts';
import type { Wait } from '../tasks/slots.ts';
import type { PresetName, WorkflowSettings } from '../workflow/workflow.ts';
import type { EditableConfig } from './config-edit.ts';
import type { BranchResult } from '../enforce/branch-cleanup.ts';
// JSON shapes of the dashboard API. The Next.js app imports these through a path alias,
// so a change here breaks the build on both sides. Type-only imports keep this file free of runtime code.

import type { ProjectConfig } from '../config.ts';
import type { SpendRange, SpendSummary } from '../cost/spend.ts';
import type { DropBack, KillState, AutoTier } from '../enforce/state.ts';
import type { Job, LedgerEvent, Outcome, Report, StoredDecision } from '../ledger.ts';
import type { ProjectReport, TierStats } from '../outcomes.ts';
import type { Proof } from '../proof/store.ts';
import type { MergeWatch, WatchStatus } from '../revert/store.ts';
import type { EarlierPlan } from '../tasks/earlier-plans.ts';
import type { Finding, AgentRole, AgentRun, Task, TaskState } from '../tasks/types.ts';
import type { ActivityEntry, ChangedFile, ChecksState, PollStatus } from '../types.ts';
import type { FailingCheck } from '../hosts/host.ts';
export type { FailingCheck };
export type { ReleasesView } from '../releases.ts';
export type { ReleaseNotes, ReleaseSection } from '../release-notes.ts';
export type { SetupCheck, SetupReport } from '../setup/checks.ts';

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
  /** The task's number in its project: what to show and to link to. */
  num?: number;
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
  num?: number;
  signal: Signal;
}

export interface AgentNow {
  task: number;
  num: number;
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
  /** Why it is stopped: this project, all projects, or the MASNA_KILL_SWITCH env var. */
  killScope?: 'project' | 'global' | 'env';
  signals: { running: number; needsYou: number; brokeMain: number };
  /** Active tasks, most urgent first. */
  now: { kind: NowKind; taskId: number; num: number; since: string }[];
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
  /** The project takes tasks from a GitHub board. */
  board?: boolean;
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

/** One reason behind a PR's tier, ready for plain wording. */
export interface ReasonItem {
  /** A tripwire name, or 'size', 'policy-medium', 'author', 'ai', 'start', 'raw'. */
  id: string;
  /** The number, path, rule or tier the reason is about. */
  detail?: string;
  /** The project policy's own reason for a project tripwire, or the stored text for 'raw'. */
  text?: string;
}

export type CiState = 'passing' | 'failing' | 'running' | null;

export type PrFilter = 'open' | 'needs_you' | 'auto_merging' | 'ci_failing' | 'merged_7d' | 'all';

export interface PrRow {
  decision: StoredDecision;
  outcome: Outcome | null;
  reasons: ReasonItem[];
  taskId: number | null;
  taskNum: number | null;
  /** Read live from GitHub for open PRs; otherwise from the recorded verdict, or null when unknown. */
  ci: CiState;
  ciLive: boolean;
  /** Masna merges this project's PRs but it lists no CI, so a person's approval is the only check. */
  ciUnlisted: boolean;
  /** It will merge with no person once CI is green. */
  mergesAlone: boolean;
  /** A person approved this head and Masna is merging it, or trying again. */
  approved: boolean;
}

export interface PrListView {
  project: string;
  filter: PrFilter;
  counts: Record<PrFilter, number>;
  rows: PrRow[];
  report: ProjectReport;
  health: ProjectHealthView;
  /** Why PRs here cannot be approved and merged from the dashboard, or null when they can. */
  mergeBlocked: string | null;
}

export interface PrDetail {
  project: string;
  repo: string;
  history: StoredDecision[];
  reasons: ReasonItem[];
  taskId: number | null;
  taskNum: number | null;
  files: ChangedFile[];
  outcome: Outcome | null;
  report: Report | null;
  inFlight: boolean;
  watch: MergeWatch | null;
  ci: CiState;
  ciLive: boolean;
  /** Masna merges this project's PRs but it lists no CI, so a person's approval is the only check. */
  ciUnlisted: boolean;
  /** Why this PR's project cannot merge from the dashboard, or null when it can. */
  mergeBlocked: string | null;
  /** The person who approved the current head in the dashboard, if anyone. */
  approvedBy: string | null;
  /** Why CI is failing, when it is and GitHub let us read it. */
  failing: FailingCheck[] | null;
  /** GitHub refused to merge the current head: why, and whether Masna will try again. */
  refused: { message: string; retrying: boolean } | null;
  /** It will merge with no person once CI is green. */
  mergesAlone: boolean;
  /** What happens to the PR's branch after it merges, and what did happen. */
  branch: BranchView;
}

/** The PR's branch after merge: the project's setting, the PR's own choice, and the result. */
export interface BranchView {
  /** The head branch; null when the stored facts do not have it. */
  name: string | null;
  /** In a fork: Masna never deletes it. */
  fromFork: boolean;
  /** The project's delete_branch setting. */
  projectDeletes: boolean;
  /** This PR's own choice; null follows the project. */
  choice: 'keep' | 'delete' | null;
  /** Whether Masna will delete it once the PR merges. */
  willDelete: boolean;
  /** What happened after the merge (or a Delete branch), if anything was tried. */
  result: BranchResult | null;
  /** Whether this dashboard may change the choice or delete the branch. */
  canChange: boolean;
  /** Approved and merging: the per-PR choice can no longer change. */
  locked: boolean;
}

export type { WatchStatus };

/**
 * The stages a task can move through. Every task has the eight core ones; Challenge (review set to
 * debate) and Fix PR comments (fix_pr_comments on) only show for tasks whose workflow has them.
 */
export type StageId = 'request' | 'plan' | 'approve' | 'build' | 'local-ci' | 'review' | 'challenge' | 'pr' | 'pr-fixes' | 'ci-fixes' | 'merge' | 'watch';

/** The workflow a task runs under, fixed when it was created, as the task page draws it. */
export interface TaskWorkflowView {
  preset: PresetName;
  /** The preset's display name, such as Careful. */
  name: string;
  settings: WorkflowSettings;
}

/** The piece of a run a step belongs to, finer than its stage: what the task page's graph draws. */
export type RunPart = 'request' | 'plan' | 'approve' | 'build' | 'conflicts' | 'fix' | 'tests' | 'local-ci' | 'visual' | 'review' | 'challenge' | 'pr' | 'merge';

/** One line of a task's timeline. */
export interface SpecialistStep {
  name: string;
  runId?: number;
  durationMs?: number;
  /** What it said, in a sentence; how many findings it added. Both unknown for older reviews. */
  note?: string;
  findings?: number;
  running?: true;
  failed?: true;
}

export interface HistoryStep {
  at: string;
  stage: StageId;
  kind: 'done' | 'now' | 'needs' | 'stuck' | 'info';
  actor: string;
  text: string;
  links: { label: string; href: string }[];
  /** Where the agent's log is kept on the factory machine (no endpoint serves it). */
  logPath?: string;
  /** The agent run behind this step: the dashboard can show what it did. */
  runId?: number;
  /** What the step's icon shows beyond its kind: a person acted, a warning, a retry, an outside change, the PR. */
  icon?: HistoryIcon;
  /** This step starts a new round of work: the first build, a PR conflict, failing CI, PR comments. A new plan stays in its round. */
  starts?: 'build' | 'conflict' | 'ci' | 'comments';
  /** How long the agent or check behind this step ran. */
  durationMs?: number;
  /** One line under the step: what the agent said it did, a test count, a reason. */
  note?: string;
  /** The short label on the step when its stage title would mislead (Fix, Tests, Local CI). */
  chip?: string;
  /** Set on the steps the graph draws. */
  part?: RunPart;
  /** The specialists that read the change after the main reviewer, in the order they ran. */
  reviewers?: SpecialistStep[];
  /** The step's result in a few words: "55 passed", "1 blocking", "5 files". */
  fact?: string;
  /** It did not simply pass: something failed or blocks (bad), or it could not run or stopped (warn). */
  result?: 'bad' | 'warn' | 'skipped';
  /** Routine bookkeeping (started, linked, installed): hidden under "Key steps". */
  quiet?: true;
  /** Approved, but other tasks of the project build first. */
  waiting?: true;
  /** A plan that a later plan replaced. */
  replaced?: true;
  /** The step on top that says where the task is now; not one of its recorded steps. */
  current?: true;
}

export type HistoryIcon = 'person' | 'warn' | 'retry' | 'conflict' | 'ci' | 'comment' | 'edit' | 'pr' | 'merge';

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
  /** Who the open PR waits on; null when it is closed or not judged yet. */
  waiting: 'needs_you' | 'approved' | 'auto_merging' | 'ci_failing' | 'pending' | null;
  files: { path: string; additions: number; deletions: number }[];
}

/** A task as the tasks list shows it. */
export type TaskRow = Task & {
  /** Set while the task is held: it waits for Resume. */
  held?: HeldTask;
  mergedBy?: 'factory' | 'person';
  costUsd?: number;
  elapsedMs: number;
  watch: { status: WatchStatus } | null;
  workflow?: TaskWorkflowView;
  /** The agent run going on now, when it can be watched. */
  liveRun?: number;
  /** How long agents worked on it: the sum of its plan, tests, build, review, challenge and fix runs. Absent when none ran. */
  agentMs?: number;
  /** The size of its pull request as the gate last judged it. Absent before the first judgement. */
  changes?: { files: number; additions: number; deletions: number };
  /**
   * Of the lines its pull request changes (`total`), how many are to read (`lines`) and how many are
   * covered by tests written first; the rest is mechanical. Only while the task is open, and once the gate has judged it.
   */
  read?: { lines: number; covered: number; total: number };
};

/** What the workers are doing now, and how many of each kind may run at once. */
export interface QueueCounts {
  jobs: number;
  agents: number;
  waiting: number;
  failed: number;
  capacity: { jobs: number; agents: number };
}

/** A task a person paused, or that reached its cost limit: nothing new starts until Resume. */
export interface HeldTask {
  reason: 'paused' | 'cost limit';
  /** What it had cost and the limit it reached, in USD. */
  spent?: number;
  limit?: number;
}

export interface FindingRound {
  n: number;
  findings: (Finding & {
    key: string;
    /** 'fixed' is the reviewer's word (or, for Masna's own checks, that they stopped firing). */
    status: 'open' | 'fixed' | 'dismissed';
    /** The round that found it fixed. */
    closed?: number;
    /** Raised by one of Masna's own checks, not by a reviewer. */
    check?: boolean;
  })[];
}

export interface TaskDetail {
  task: Task & { held?: HeldTask };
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
  /** Set while a dashboard task of a Linear project has no Linear issue yet: why, or '' when it is simply waiting. */
  linearPending?: string;
  /** With linearPending: the missing counterpart is a GitHub board card. */
  pendingBoard?: boolean;
  /** Test-first tasks: what was written before the code, and what waits for you. */
  tests?: TaskTests;
  /** The workflow this task runs under (not the project's current one, which may have changed since). */
  workflow: TaskWorkflowView;
  /** The steps agents could not make while building: those Masna prepares for approval, and yours. */
  steps?: Omit<ManualStep, 'contents' | 'before'>[];
  /** While the plan waits for you: unmerged tasks that touch the same files. Absent when there are none. */
  overlaps?: Overlap[];
  /** Set while an approved task waits for other tasks of its project before it builds. */
  waitsFor?: Wait;
  /**
   * The plans this task had before the one in `task.plan`, newest first, each with why it was
   * replaced. Absent when none is kept: the task had one plan, or its plans were replaced before
   * Masna kept them.
   */
  earlierPlans?: EarlierPlan[];
  /**
   * The findings by the review round that raised them, with what became of each. Absent until a
   * second round has run.
   */
  findingRounds?: FindingRound[];
  /** The change can be read before its pull request exists: when the shown copy of it was saved. */
  unpushed?: string;
  /**
   * What the person may ask of the agents on this task now: each is null when it can be asked, else
   * the sentence that says why not. `moreRounds`: for a stuck task whose rounds ran out, how many more a retry allows.
   */
  asks: TaskAsks;
}

export interface TaskAsks {
  /** "Ask agent to fix" and "Send back with a note". */
  fix: string | null;
  /** "Not a problem" on a finding. */
  dismiss: string | null;
  /** "Give the agents a hint" on a stuck task. */
  hint: string | null;
  /** "Send a note" while agents write: null when it can be sent; left out when nothing is being written. */
  note?: string | null;
  /** "Accept and finish" on a stuck task. */
  accept: string | null;
  /** For a stuck task whose rounds ran out: how many more a retry allows. Null when a retry is a plain retry. */
  moreRounds: number | null;
}

export interface TaskTests {
  phase: 'none' | 'written' | 'locked' | 'skipped';
  /** Whether the tests failed on the old code, as they should. */
  red?: 'failed' | 'unverified' | 'passed';
  /** Why none were written. */
  note?: string;
  cases: { name: string; file?: string; hidden?: boolean }[];
  /** The locked files with their contents (the hidden ones are for your eyes only). */
  files: { path: string; hidden: boolean; content: string }[];
  /** Locked files an agent changed, which were put back. */
  restored: string[];
  /** What the second reviewer still saw after the tests were rewritten. */
  concerns?: string[];
  waiting?: { why: 'approval' | 'not_red' | 'dispute'; disputes?: { test: string; reason: string }[] };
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

/** What GitHub had not answered when the settings were read; the page is told when it has. */
export type SettingsPart = 'rules' | 'policy' | 'autoDelete' | 'github' | 'defaultBranch';

export interface SettingsView {
  pending: SettingsPart[];
  /** What each agent runs when no model or effort is picked, once its tool has said. */
  defaults: AgentDefaults;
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
  /** The settings the dashboard can change (individual deployments), as they are now. */
  config: EditableConfig;
  /** GitHub's default branch, used when no base branch is set. Null: not readable. */
  defaultBranch: string | null;
  /** The repository's own "Automatically delete head branches" setting: true makes a PR's "Keep" impossible. Null: not readable. */
  repoDeletesBranches: boolean | null;
  /** Whose PRs this factory works on now, and your GitHub login it goes by (null: not known, so every PR). */
  prScope: { scope: 'mine' | 'all'; login: string | null; bot: string | null };
  github: GitHubIdentityView;
  /** The variable that holds this project's Linear key (the usual one before it uses Linear), and whether a key is in it. */
  linearKey: { env: string; set: boolean };
  /** The predefined agent stacks, for the picker. */
  stacks: { name: string; tools: string; base: string }[];
}

/** Who the factory is on GitHub for this project. */
export interface GitHubIdentityView {
  via: 'app' | 'tokens';
  /** The App's bot name, when the factory has an App. */
  bot: string | null;
  /** Whether the App is installed on this repo (null when there is no App or it could not be checked). */
  installed: boolean | null;
  installUrl: string | null;
  error: string | null;
}

export interface SpendView {
  project: string | null;
  month: string;
  summary: SpendSummary;
}

export type InsightsPeriod = 'month' | 'week';

/** The numbers on the Insights page: one project's, or every project's when `project` is null. */
export interface InsightsView {
  project: string | null;
  /** This UTC month so far, or the last 7 days. */
  period: InsightsPeriod;
  from: string;
  to: string;
  /** Pull requests the gate judged in the period; one judged again counts once. */
  judged: number;
  /** Judged pull requests that merged in the period, and how many of those Masna merged with no person. */
  merged: number;
  mergedAlone: number;
  spend: SpendRange;
  /**
   * How long things waited for the person before the answer came, for answers given in the period:
   * plans sent for approval, tests held for approval, and judged pull requests approved in Masna.
   * The median is null when nothing was answered.
   */
  reviewTime: { medianMs: number | null; waits: number; plans: number; tests: number; prs: number };
  /** Merges per UTC day for the last 14 days, oldest first; null before the gate judged a pull request. */
  daily: (number | null)[];
}

export interface LedgerView {
  project: string | null;
  /** One story: a task's or a PR's events, oldest first. */
  filter: { task?: number; pr?: number } | null;
  /** The number of each task the events name, by id. */
  taskNums: Record<number, number>;
  filterError?: string;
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
  can: { killOn: boolean; killOff: boolean; tiers: boolean; approve: boolean; merge: boolean; tasks: boolean; recheck: boolean; retryJobs: boolean; config: boolean };
  /** Masna's version, and whether it runs from its Docker image. */
  version?: string;
  inContainer?: boolean;
  /** The Mac app started this Masna: its person has no `masna` command. */
  desktop?: boolean;
}

/** The build of the agents' images, running or last run. */
export interface ImageBuildView {
  status: 'running' | 'done' | 'failed';
  startedAt: string;
  endedAt: string | null;
  /** The image being built, and which one of how many. */
  image: string | null;
  n: number;
  of: number;
  /** The step Docker is on, e.g. "[2/6] RUN npm ci". */
  step: string | null;
  error: string | null;
  /** The end of what Docker printed, when it failed. */
  log: string | null;
}

/** Signing the agents in to Claude from the dashboard. */
export interface SignInView {
  /** preparing: checking Docker and building the image; waiting: the link is there and a code can be sent. */
  status: 'preparing' | 'starting' | 'waiting' | 'checking' | 'done' | 'failed';
  url: string | null;
  error: string | null;
}

/** GET /api/setup/work: what the Get started card's buttons are doing, and what its forms offer. */
export interface SetupWorkView {
  build: ImageBuildView | null;
  signIn: SignInView | null;
  stacks: { name: string; tools: string }[];
  /** Each project's toolchain; ownImage: it names its own base image or a finished one. */
  projects: { id: string; stack: string | null; ownImage: boolean }[];
}

/** GET /api/setup/policy: a project's policy file, for the form that adds one through a pull request. */
export interface PolicyFileView {
  repo: string;
  path: string;
  /**
   * form: ask for the commands; waiting: the pull request is open; ready: the default branch has a
   * test command; blocked: a person has to do something first, said in `error`.
   */
  state: 'form' | 'waiting' | 'ready' | 'blocked';
  /** The file is there and only lacks its commands. */
  exists: boolean;
  /** What the form starts with, and the repo files it was guessed from. */
  install: string;
  test: string;
  evidence: string[];
  /** The open pull request, or the last one when it was closed without merging. */
  pr: { number: number; url: string } | null;
  /** The file on GitHub, when it has to be changed by hand. */
  fileUrl: string | null;
  error: string | null;
}

export interface ActionResult {
  ok: boolean;
  status: number;
  error?: string;
  /** Short heading for the HTML message page. */
  title?: string;
  id?: number;
  /** For a note: whether a working agent takes it now, or the next one does. */
  heard?: 'now' | 'next';
  /** A new task's number, for its address. */
  num?: number;
  /** What a successful action means for the person (e.g. a restart it needs). */
  note?: string;
}

/** A "something changed" nudge on the live stream; the app refetches what it shows. */
export interface LiveEvent {
  type: string;
  project: string | null;
  pr?: number;
  task?: number;
}

/** The factory's own settings (GET /api/factory). */
export interface CredentialRow {
  name: string;
  /** What the factory uses it for, in words. */
  purpose: string;
  set: boolean;
  /** Projects that name it (empty for factory-wide ones). */
  projects: string[];
  /** False when the factory does not need it now (e.g. a GitHub token while the App is used). */
  needed: boolean;
  /** Not needed yet, but listed with the rest: a feature waits for it. */
  offer?: boolean;
  /** How to make it with only the access the factory needs, when the factory knows. */
  howTo?: string;
  /** The dashboard can store it; false for a name that does not read like a key. */
  canSave?: boolean;
}

export interface FactoryView {
  deployment: 'individual' | 'team';
  home: string;
  /** The config file's path. */
  configFile?: string;
  /** Who plans are approved as from this dashboard. */
  actor: string | null;
  github: {
    app: null | {
      appId: string;
      slug: string | null;
      name: string | null;
      owner: string | null;
      /** Where the App is renamed (its bot name) or its picture changed. */
      settingsUrl: string | null;
      installUrl: string | null;
      /** masna.yml, or the MASNA_APP_* variables in the environment the factory started with. */
      source: 'config' | 'environment';
      error: string | null;
    };
    projects: { id: string; repo: string; installed: boolean | null; error: string | null }[];
  };
  credentials: CredentialRow[];
  kill: null | { on: boolean; scope?: string; by?: string; at?: string };
  serve: { pollSeconds: number; webhooks: boolean; password: boolean };
  projects: { id: string; repo: string; mode: string; pipeline: boolean }[];
}


export interface QueueJobView {
  id: number;
  project: string;
  kind: string;
  /** The PR number, or the task's number for task jobs (0 for Linear and board sync). */
  ref: number;
  reason: string;
  attempts: number;
  lastError: string | null;
}

export interface WorkerSettingsView {
  jobs: number;
  agents: number;
  containerCpus: number;
  containerMemoryGb: number;
}

export interface QueueView {
  /** Whether the agent images are rebuilt weekly. */
  agentUpdates: boolean;
  settings: WorkerSettingsView;
  /** True when the settings are the defaults (nothing in masna.yml). */
  defaults: boolean;
  machine: { cpus: number; memoryGb: number; docker: { cpus: number; memoryGb: number } | null };
  suggested: { jobs: number; agents: number };
  warnings: string[];
  /** One entry per slot: what it runs now, or null when idle. */
  slots: { lane: 'jobs' | 'agents'; job: (QueueJobView & { startedAt: string }) | null }[];
  agents: { runId: number; project: string; taskId: number; num: number; title: string; role: string; runner: string; startedAt: string }[];
  waiting: (QueueJobView & { runAfter: string })[];
  failed: { cause: string; jobs: (QueueJobView & { updatedAt: string })[] }[];
  last24h: { kind: string; done: number; failed: number }[];
  counts: { running: number; waiting: number; failed: number };
}

export type PipelineStageId =
  | 'request' | 'plan' | 'approve' | 'write-tests' | 'build' | 'tests' | 'local-ci' | 'visual' | 'review' | 'specialists' | 'challenge' | 'fix'
  | 'pr' | 'pr-fixes' | 'conflicts' | 'ci-fixes' | 'own-pr-review' | 'gate' | 'merge' | 'watch';

/** A task or PR sitting at a stage now. */
export interface PipelineItem {
  kind: 'task' | 'pr';
  ref: number;
  title: string;
  since: string | null;
  /** Why it is stuck, when it is. */
  stuck: string | null;
  note?: string;
}

export interface PipelineStage {
  id: PipelineStageId;
  title: string;
  /** 'task': only work the factory builds; 'both': every PR, the factory's and ones opened by hand. */
  path: 'task' | 'both';
  actor: 'you' | 'agent' | 'factory';
  does: string;
  on: boolean;
  off: string | null;
  /** Why this project cannot run the step whatever the workflow says, such as a policy without a test command. */
  unavailable?: string;
  /** The step's job in a few words, for the graph; the dashboard fills it from the workflow it shows. */
  short?: string;
  /** This project's settings for the stage. edit: a dashboard link, 'policy' (.masna/policy.yml, by PR), or null. */
  config: { label: string; value: string; edit: string | null }[];
  now: PipelineItem[];
  /** The last `days`: how many went through, how many succeeded, typical time, cost. */
  stats: { runs: number; ok: number; stuck: number; medianMs: number | null; costUsd: number | null; label: string };
  breakdown: { label: string; n: number }[];
  recent: { kind: 'task' | 'pr'; ref: number; title: string; at: string; ok: boolean | null; note: string }[];
}

export interface PipelineView {
  project: string;
  repo: string;
  days: number;
  /** Whose PRs the gate works on. */
  prs: 'mine' | 'all';
  policyError: string | null;
  /** Whether the task pipeline is on for the project, whatever the workflow says. */
  pipelineOn: boolean;
  /** The project's workflow: preset, its one-line summary, and the settings changed on top of it. */
  workflow?: WorkflowView;
  stages: PipelineStage[];
}

/** The Pipeline tab's workflow editor. */
export interface WorkflowView {
  preset: PresetName;
  name: string;
  summary: string;
  customized: (keyof WorkflowSettings)[];
  hash: string;
  settings: WorkflowSettings;
  stages: { id: string; name: string; path: 'task' | 'pr'; locked: string | null; on: boolean; note: string | null }[];
  presets: { id: PresetName; name: string; summary: string; settings: WorkflowSettings }[];
  /** Tasks still on their way to a PR: while there are any, the workflow cannot change. */
  lockedBy: { id: number; num: number; title: string; state: string }[];
  lockReason: string | null;
  /** False on a team deployment, which changes settings in masna.yml. */
  editable: boolean;
  /** The project's own builder and reviewer, which run a step nothing was picked for. */
  agents: { runner: 'claude-code' | 'codex' | 'opencode'; reviewer: 'claude-code' | 'codex' | 'opencode' };
  /** Whether each agent's sign-in is saved, and under which env var (never its value). */
  providers: Record<'claude-code' | 'codex' | 'opencode', { ready: boolean; env: string }>;
  /** Models offered per agent; others can be typed in. */
  modelChoices: Record<'claude-code' | 'codex' | 'opencode', { id: string; name: string; efforts?: string[]; defaultEffort?: string }[]>;
  /** What each agent runs when no model or effort is picked, once its tool has said. */
  defaults: AgentDefaults;
  /** The effort levels offered for a model that does not name its own. Empty: none for that agent. */
  effortChoices: Record<'claude-code' | 'codex' | 'opencode', string[]>;
  builtinSpecialists: { id: string; name: string; focus: string }[];
  /** What the repo policy already asks for, which no workflow can take away. Null when it could not be read. */
  policySpecialists: ReviewLensRules | null;
}

/** One step of a to-do list an agent keeps. */
export interface RunTodo {
  text: string;
  status: 'todo' | 'doing' | 'done';
}

export type RunTool = 'read' | 'edit' | 'write' | 'run' | 'search' | 'other';

/** What an agent did, in the same words for every agent. Saved as it happens, one JSON line each. */
export type RunEventBody =
  | { type: 'prompt'; text: string }
  | { type: 'model'; model: string }
  | { type: 'say'; text: string }
  /** A summary of the model's thinking; the raw thinking is never available. */
  | { type: 'think'; text: string }
  | { type: 'tool'; id: string; tool: RunTool; name: string; target: string; added?: number; removed?: number; diff?: string }
  | { type: 'tool_end'; id: string; ok: boolean; output?: string; lines?: number }
  | { type: 'todo'; items: RunTodo[] }
  | { type: 'error'; text: string }
  | { type: 'result'; ok: boolean; text?: string; costUsd?: number; tokens?: number }
  /** The log reached its size limit: what came after is not shown. */
  | { type: 'cut' };
export type RunEvent = RunEventBody & { at: string };

/** GET /api/tasks/:id/runs/:run/events?after=N */
export interface RunFeed {
  run: { id: number; role: string; runner: string; startedAt: string; endedAt: string | null; ok: boolean; summary: string; logPath: string | null; costUsd?: number; tokens?: number; model?: string };
  /** False when nothing was recorded for this run: an older run, or a step that is not an agent's. */
  recorded: boolean;
  events: RunEvent[];
  /** Pass as `after` to get what comes next. */
  next: number;
  timeLimitMinutes: number | null;
  /** What each agent container may use. */
  containerCpus?: number;
  containerMemoryGb?: number;
}

/** GET /api/projects/:id/memory: the notes agents share between tasks, kept in the repo. */
export interface MemoryView {
  path: string;
  /** False when the pipeline or the workflow's memory setting is off. */
  on: boolean;
  /** unknown: GitHub could not be asked. */
  state: 'present' | 'none' | 'unknown';
  url: string | null;
  notes: number;
  /** Masna's open pull request with new notes. */
  pr: { number: number; url: string } | null;
  /** New notes come as a pull request; otherwise they apply at once and are listed in \`changes\`. */
  byPr: boolean;
  /** Learned changes that wait for your yes, then the recently applied ones you have not answered. */
  changes: MemoryChangeView[];
}

export interface MemoryChangeView {
  id: string;
  at: string;
  kind: 'add' | 'update' | 'remove';
  text: string;
  /** The note an update replaced. */
  was?: string;
  /** Where it came from: "review finding, task 2". */
  source: string | null;
  waiting: boolean;
  /** Whose comment it came out of, when not yours. */
  by?: string;
}

/** GET /api/projects/:id/rules: the repo's MASNA.md, which every agent reads and the reviewer enforces. */
export interface RulesView {
  path: string;
  /** unknown: GitHub could not be asked. */
  state: 'present' | 'none' | 'unknown';
  url: string | null;
  /** Longer than agents are given; the rest is left out. */
  tooLong: boolean;
  /** False when the workflow has agent review off, so nothing checks the change against the rules. */
  reviewed: boolean;
  /** The task that is writing the file, while it is not finished. */
  task: { id: number; num: number } | null;
  draft: { title: string; body: string };
  /** Why a task cannot write it here, or null. */
  cannotDraft: string | null;
}

/** The three groups a changed file can be in: to read, covered by tests written first, or mechanical. */
export type ReadGroup = 'read' | 'covered' | 'mechanical';

/** How a pull request's changed lines split into the three groups. Lines are added plus removed. */
export interface ReadSplit {
  read: { files: number; lines: number };
  covered: { files: number; lines: number };
  mechanical: { files: number; lines: number };
  total: { files: number; lines: number };
}

export interface DiffLine {
  kind: 'add' | 'del' | 'ctx';
  /** The line's number in the old file; null on an added line. */
  old: number | null;
  /** The line's number in the new file; null on a removed line. */
  new: number | null;
  text: string;
  /** The file does not end with a line break after this line. */
  noNewline?: true;
}

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** What git prints after the second @@: usually the function the lines are in. */
  section?: string;
  lines: DiffLine[];
}

export interface FileRisk {
  level: 'high' | 'medium' | 'low';
  /** No rule covers the file, so it is high only by the policy's default. */
  noRule?: true;
  /** "Rule app", "Tripwire money: money paths". */
  why: string;
}

export interface DiffFile {
  path: string;
  /** The path before the change, on a renamed file. */
  previousPath?: string;
  status: 'added' | 'modified' | 'removed' | 'renamed';
  additions: number;
  deletions: number;
  group: ReadGroup;
  /** One line saying why the file is in its group. */
  reason: string;
  /** Reviewer findings still standing on this file. */
  findings: number;
  /** What the policy's rules say about this file; absent when the policy cannot be read. */
  risk?: FileRisk;
  hunks: DiffHunk[];
  /**
   * Why `hunks` is empty or incomplete: a binary file, a file or a whole diff over the size cap
   * (`cut` says how many lines were left out when some are shown), or a diff that could not be read.
   * A renamed file with no changed line has no hunks and no `missing`.
   */
  missing?: 'binary' | 'too_large' | 'not_read';
  /** Changed and context lines left out of `hunks` because the file is over the per-file cap. */
  cut?: number;
}

/** A pull request's diff and its reading split (GET /api/tasks/:n/diff and /api/projects/:id/prs/:n/diff). */
export interface DiffView {
  project: string;
  repo: string;
  /** Null before the task has a pull request: the lines are then from the copy saved before its last review. */
  pr: number | null;
  taskId: number | null;
  /** When that copy was saved; present only while nothing is pushed. */
  unpushed?: string;
  /** The commit the gate last judged, which the file list and the split are for; null before the first judgement. */
  headSha: string | null;
  /** The pull request on GitHub. */
  url: string | null;
  /** In the pull request's own order. */
  files: DiffFile[];
  split: ReadSplit;
  /** The files to read, in the order to read them: the ones the reviewers flagged first. */
  toRead: string[];
  /** Whether tests written first could put files in the covered group at all. */
  testsFirst: boolean;
  /** Set when some file's lines were left out to keep the answer small; each such file says so itself. */
  capped?: true;
  /**
   * Set when the diff itself could not be read: `files` and `split` then come from the gate's
   * record alone and no file has hunks. `unreachable`: GitHub did not answer or refused.
   * `too_large`: GitHub will not give a diff this big.
   */
  error?: 'unreachable' | 'too_large';
}

/** The files the Rules page shows: the merge policy, and MASNA.md. */
export type RepoFileId = 'policy' | 'rules';

export interface RepoFileView {
  file: RepoFileId;
  repo: string;
  path: string;
  /** The default branch; null when GitHub could not be asked. */
  branch: string | null;
  state: 'present' | 'missing' | 'blocked';
  /** The file on the default branch, which is the one in force. */
  text: string | null;
  /** The version in Masna's open pull request, when there is one. */
  pending: string | null;
  /** Identifies the version a save replaces. */
  blob: string | null;
  pr: { number: number; url: string } | null;
  url: string | null;
  policy: Policy | null;
  pendingPolicy: Policy | null;
  /** What to start from when there is no file yet. */
  starter: string;
  /** Why the file on the default branch cannot be read as a policy. */
  problem: string | null;
  /** The tripwires that apply whatever the policy says. */
  builtin: Tripwire[];
  /** Agents read at most this many characters (MASNA.md). */
  maxLength: number | null;
  error: string | null;
}

/** A text being edited, read as the engine would read it. */
export interface RepoFileCheck {
  text: string;
  error: string | null;
  line: number | null;
  policy: Policy | null;
}

/** GET /api/projects/:id/skipped: labelled Linear issues left alone because they are not yours. */
export interface SkippedView {
  issues: { key: string; title: string; url: string }[];
}

/** GET /api/usage: the agents in use and what is left of their plans. */
export interface UsageView {
  agents: UsageAgent[];
}

export interface UsageAgent {
  id: AgentKind;
  /** Only a subscription has windows to show; an API key is billed per use. */
  plan: 'subscription' | 'api-key';
  /** When a run last said what is left; null before the first one. */
  readAt: string | null;
  windows: { window: '5h' | 'week'; used: number; resetsAt: string }[];
  /** The weekly window's readings since it last reset, oldest first. */
  history: { at: string; used: number }[];
  /** What Masna ran on this agent in the last 7 days, at API prices. */
  week: { runs: number; usd: number };
}
