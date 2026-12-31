// Factory-level configuration: deployment mode and the registry of projects.
// Each project is an isolated workspace: its own repo, policy, mode, tokens,
// data directory and ledger rows. Projects never share state.

import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { parseBoardUrl } from './board/client.ts';
import { BOARD_TOKEN_ENV, configFile, defaultHome, GATE_CHECK, LINEAR_LABEL, POLICY_PATH } from './names.ts';
import { agentImageTag, baseImageProblem, isStack, DEFAULT_STACK, STACK_NAMES, type StackName } from './agents/stacks.ts';
import { DEFAULT_PRICES, type Price } from './cost/spend.ts';
import { TASK_STATES, type TaskState } from './tasks/types.ts';
import { AGENT_KINDS, DEFAULT_CREDENTIAL, isAgentKind, isFreeOpenCodeModel, type AgentKind } from './agents/kinds.ts';
import { MODEL_STEPS, effortFor, modelAgent, modelFor, stepRuns, parseWorkflow, resolveWorkflow, serializeWorkflow, validateWorkflow, WorkflowError, type ModelStep, type ResolvedWorkflow, type WorkflowConfig, type WorkflowSettings } from './workflow/workflow.ts';

/**
 * observe:  judge and record only; nothing is written to the git host.
 * advisory: also post the verdict on the PR (comment or check run); never blocks or merges.
 * enforce:  (Phase 3) post the required check and merge graduated, switched-on tiers.
 */
export type GateMode = 'observe' | 'advisory' | 'enforce';

/**
 * individual: one person's machine. Local SQLite, dashboard on 127.0.0.1 only, polling.
 * team:       shared service. Postgres required, dashboard login and webhook secret required.
 */
export type Deployment = 'individual' | 'team';

export type AdvisoryChannel = 'comment' | 'check_run';

export type { AgentKind };

/** Phase 2: which coding agents a project's pipeline uses. Credentials are env var names only. */
export interface AgentSettings {
  runner: AgentKind;
  reviewer: AgentKind;
  credentialEnv: string;
  reviewerCredentialEnv: string;
  /** Predefined toolchain the factory builds the image from (default node). */
  stack?: StackName;
  /** Or a pinned, Debian/Ubuntu-based image the factory builds its own layer on. */
  baseImage?: string;
  /**
   * The image the containers run. Filled in from stack or base_image; set by hand only
   * in configs from before stacks, and then the factory cannot build or vouch for it.
   */
  image: string;
  timeoutMinutes: number;
}

export interface LinearSettings {
  apiKeyEnv: string;
  /** Linear team key, e.g. ENG. */
  team: string;
  label: string;
  /** Optional Linear project name: read issues only from it, and file new ones into it. */
  project?: string;
  /**
   * Whose issues become tasks. 'mine' (the default): those assigned to the API key's owner, and
   * their own that nobody is assigned to. 'all': every labelled issue.
   */
  issues?: 'mine' | 'all';
  /** Moving a finished task's issue back to an open status starts a new task for it. Off unless set. */
  restartReopened?: boolean;
  /** Give the planner the issue's sub-issues and move them with it. Off unless set. */
  subIssues?: boolean;
  /** Linear status name for each factory state. */
  states: Record<TaskState, string>;
}

export const DEFAULT_LINEAR_STATES: Record<TaskState, string> = {
  new: 'Todo',
  planning: 'Todo',
  plan_review: 'Plan review',
  test_review: 'Plan review',
  approved: 'Approved',
  building: 'In Progress',
  reviewing: 'In Progress',
  fixing: 'In Progress',
  pr_open: 'In Review',
  done: 'Done',
  cancelled: 'Canceled',
  stuck: 'In Progress',
};

export interface BoardSettings {
  /** The GitHub Projects board, e.g. https://github.com/users/me/projects/3. */
  url: string;
  /** The env var holding a classic token with the project scope. */
  tokenEnv: string;
  /** Status column name for each factory state; the one for `new` is where cards are picked up. */
  states: Record<TaskState, string>;
  /** A finished card moved from Done or Canceled back to the pickup column starts a new task. Off unless set. */
  restartReopened?: boolean;
}

/** `states` with the given ones changed; an empty name or "default" puts a state back on Masna's own name. */
export function withLinearStates(states: Record<TaskState, string>, changes: Record<string, unknown>): Record<TaskState, string> {
  const out = { ...states };
  for (const [k, v] of Object.entries(changes)) {
    if (!TASK_STATES.includes(k as TaskState)) throw new Error(`unknown state "${k}": use one of ${TASK_STATES.join(', ')}`);
    if (typeof v !== 'string' || v.trim().length > 80) throw new Error(`the Linear status for ${k} must be a name`);
    const name = v.trim();
    out[k as TaskState] = name && name !== 'default' ? name : DEFAULT_LINEAR_STATES[k as TaskState];
  }
  return out;
}

export const DEFAULT_BOARD_STATES: Record<TaskState, string> = {
  ...DEFAULT_LINEAR_STATES,
  new: 'Ready for Masna',
  planning: 'Ready for Masna',
};

/** The one check the factory posts in enforce mode (see names.ts for its old name). */
export { GATE_CHECK } from './names.ts';

/** gate: the factory's check is the only required check. reviews: GitHub's required reviews stay on. */
export type EnforceStyle = 'gate' | 'reviews';
export type EnforceIdentity = 'app' | 'token';
export type MergeMethod = 'merge' | 'squash' | 'rebase';

/** Phase 3: how a project enforces. Secrets are env var names only. */
export interface EnforceSettings {
  style: EnforceStyle;
  identity: EnforceIdentity;
  appIdEnv: string;
  appKeyEnv: string;
  tokenEnv?: string;
  mergeMethod: MergeMethod;
  /** CI that must be green, by the name GitHub shows. */
  ciChecks: string[];
  /** After a merge breaks the default branch: auto (revert the factory's own clear-cut merges), ask (always hand people a revert), off. */
  revert: RevertMode;
  /** How long after a merge its checks are watched. */
  revertWatchHours: number;
}

export type RevertMode = 'auto' | 'ask' | 'off';

export function enforceSettings(p: Pick<ProjectConfig, 'enforce'>): EnforceSettings {
  const e = p.enforce ?? {};
  return {
    style: e.style ?? 'gate',
    identity: e.identity ?? 'app',
    appIdEnv: e.appIdEnv ?? 'MASNA_APP_ID',
    appKeyEnv: e.appKeyEnv ?? 'MASNA_APP_PRIVATE_KEY',
    ...(e.tokenEnv ? { tokenEnv: e.tokenEnv } : {}),
    mergeMethod: e.mergeMethod ?? 'squash',
    ciChecks: e.ciChecks ?? [],
    revert: e.revert ?? 'auto',
    revertWatchHours: e.revertWatchHours ?? 24,
  };
}

/** Env vars the chosen enforce identity needs that are not set. */
export function enforceEnvMissing(p: Pick<ProjectConfig, 'enforce'>, env: Record<string, string | undefined>): string[] {
  const e = enforceSettings(p);
  const need = e.identity === 'app' ? [e.appIdEnv, e.appKeyEnv] : [e.tokenEnv ?? 'token_env'];
  return need.filter((n) => !env[n]);
}

/** The env var an agent signs in with here: the project's own for the agent it named it for, else the usual one. */
function credentialOf(p: Pick<ProjectConfig, 'agent'>, role: string, kind: AgentKind): string {
  const a = agentSettings(p);
  const builder: [AgentKind, string] = [a.runner, a.credentialEnv];
  const reviewer: [AgentKind, string] = [a.reviewer, a.reviewerCredentialEnv];
  const order = role === 'review' || role === 'challenge' ? [reviewer, builder] : [builder, reviewer];
  return order.find(([k]) => k === kind)?.[1] ?? DEFAULT_CREDENTIAL[kind];
}

const otherThan = (reviewer: AgentKind): AgentKind => (reviewer === 'claude-code' ? 'codex' : 'claude-code');

/** An agent for a role and the env var it signs in with. Without `kind`, the project's own agent for that role. */
export function agentFor(p: Pick<ProjectConfig, 'agent'>, role: string, kind: AgentKind | null = null): { kind: AgentKind; credentialEnv: string } {
  const a = agentSettings(p);
  const k = kind ?? (role === 'review' ? a.reviewer : role === 'challenge' ? otherThan(a.reviewer) : a.runner);
  return { kind: k, credentialEnv: credentialOf(p, role, k) };
}

export interface StepSetup {
  kind: AgentKind;
  /** Null: the agent's own default. */
  model: string | null;
  /** Null: the agent's own default. */
  effort: string | null;
  credentialEnv: string;
}

/**
 * Which agent and model run a step. A model picked for the step picks its agent (an agent's name picks
 * it with its own default). A step left alone follows the default model, except a reviewer that
 * masna.yml names apart from the builder, and the challenger, which stays a second opinion. With
 * neither, the project's agent for that role runs it. The specialists run as the Review step does,
 * its effort included, until a model is picked for them.
 */
export function stepSetup(p: Pick<ProjectConfig, 'agent'>, s: WorkflowSettings, step: ModelStep): StepSetup {
  const a = agentSettings(p);
  const own = s.models?.[step];
  const def = s.models?.default;
  if (step === 'specialists' && !own) {
    const review = stepSetup(p, s, 'review');
    return s.efforts?.specialists ? { ...review, effort: effortFor(s.efforts, step, review.kind) } : review;
  }
  let kind: AgentKind;
  if (own) kind = modelAgent(own);
  else if (step === 'challenge') kind = s.challenger ?? otherThan(stepSetup(p, s, 'review').kind);
  else if (step === 'review' && a.reviewer !== a.runner) kind = a.reviewer;
  else if (def) kind = modelAgent(def);
  else kind = step === 'review' ? a.reviewer : a.runner;
  const model = own ? (isAgentKind(own) ? null : own) : modelFor(s.models, step, kind);
  return { kind, model, effort: effortFor(s.efforts, step, kind), credentialEnv: credentialOf(p, step === 'challenge' ? step : step === 'review' || step === 'specialists' ? 'review' : 'build', kind) };
}

/** The env vars a project's agents sign in with, the challenger aside (it has a stand-in). */
export function projectCredentials(p: Pick<ProjectConfig, 'agent' | 'workflow' | 'pipeline'>): string[] {
  const a = agentSettings(p);
  if (!p.pipeline) return [...new Set([a.credentialEnv, a.reviewerCredentialEnv])];
  const s = resolveWorkflow(p.workflow).settings;
  return [...new Set(MODEL_STEPS.filter((step) => step !== 'challenge' && stepRuns(s, step)).map((step) => stepSetup(p, s, step).credentialEnv))];
}

/**
 * True when everything that signs in with this env var is OpenCode on a free model, which needs no key.
 */
export function runsOnFreeModelsOnly(projects: Pick<ProjectConfig, 'agent' | 'workflow' | 'pipeline'>[], credentialEnv: string): boolean {
  let used = false;
  for (const p of projects) {
    if (!p.pipeline) continue;
    const s = resolveWorkflow(p.workflow).settings;
    for (const step of MODEL_STEPS) {
      const who = stepSetup(p, s, step);
      if (!stepRuns(s, step) || who.credentialEnv !== credentialEnv) continue;
      if (who.kind !== 'opencode' || !who.model || !isFreeOpenCodeModel(who.model)) return false;
      used = true;
    }
  }
  return used;
}

/** The project's agent settings with defaults filled in. */
export function agentSettings(p: Pick<ProjectConfig, 'agent'>): AgentSettings {
  const a = p.agent ?? {};
  const runner = a.runner ?? 'claude-code';
  const credentialEnv = a.credentialEnv ?? DEFAULT_CREDENTIAL[runner];
  const reviewer = a.reviewer ?? 'claude-code';
  return {
    runner,
    reviewer,
    credentialEnv,
    reviewerCredentialEnv: a.reviewerCredentialEnv ?? (reviewer === runner ? credentialEnv : DEFAULT_CREDENTIAL[reviewer]),
    ...(a.baseImage ? { baseImage: a.baseImage } : { stack: a.stack ?? DEFAULT_STACK }),
    image: a.image ?? agentImageTag(a.baseImage ? { baseImage: a.baseImage } : { stack: a.stack ?? DEFAULT_STACK }),
    timeoutMinutes: a.timeoutMinutes ?? 20,
  };
}

export interface ProjectConfig {
  id: string;
  host: 'github';
  repo: string; // owner/name
  /** GitHub API base URL; change for GitHub Enterprise Server. */
  apiUrl: string;
  /** Env var holding a READ-ONLY token for this project (team GitHub App / CI secret). */
  tokenEnv: string;
  /** Env var holding the token used to post advisory results (needs pull_requests:write or checks:write). Kept separate from reads. */
  writeTokenEnv?: string;
  /** Where advisory verdicts go: a single updated PR comment, or a check run (GitHub App tokens only). */
  advisoryChannel: AdvisoryChannel;
  /** Path of the policy file inside the project's repo, read from the default branch. */
  policyPath: string;
  /** Optional local policy file; overrides the repo one (for trying policies before committing them). */
  localPolicy?: string;
  mode: GateMode;
  /** Phase 2: let the factory plan, build and open PRs for tasks. Off by default. */
  pipeline?: boolean;
  /**
   * How many of this project's tasks may build at once (1 unless set). Above 1, a task that changes a
   * file of an unmerged task waits for that merge. `workers.agents` stays the limit for all projects.
   */
  tasksAtOnce?: number;
  /** The branch work starts from and pull requests merge into; unset, GitHub's default branch. Policy, rules and memory always come from the default branch. */
  baseBranch?: string;
  /** Run the policy's install command before the planner, so it can read installed dependencies. Off unless set. */
  installBeforePlan?: boolean;
  /**
   * Testing only: let the pipeline push and open PRs while the default branch is not protected
   * (e.g. a private repo on a free GitHub plan). Off unless set; every such push is on the ledger.
   */
  allowUnprotectedBranch?: boolean;
  /**
   * Whose pull requests the factory works on. 'mine': yours (github_login) and the factory's own;
   * anyone else's is left to people (in enforce mode its required check always needs a person).
   * 'all': every PR on the repository. Default: 'mine' for an individual factory, 'all' for a team.
   */
  prs?: 'mine' | 'all';
  /**
   * Delete a merged PR's branch once GitHub reports it merged, however it merged (Masna, the merge
   * queue, GitHub auto-merge or a person). Each PR can override it from its page. Off unless set.
   */
  deleteBranch?: boolean;
  /** Your GitHub username on this project's repository, when it differs from the factory's `github_login`. */
  githubLogin?: string;
  /** Env var holding a token allowed to push masna/* branches and open PRs. Required with pipeline. */
  pushTokenEnv?: string;
  agent?: Partial<AgentSettings>;
  linear?: LinearSettings;
  /** Tasks from a GitHub Projects board. A project has this or linear, not both. */
  board?: BoardSettings;
  /** Phase 3: used when mode is enforce (and to keep posting the check while branch rules require it). */
  enforce?: Partial<EnforceSettings>;
  /** The project's workflow: a preset and the settings changed on top of it. None means Standard. */
  workflow?: WorkflowConfig;
}

/** The workflow a project runs, with its preset's defaults filled in. */
export function workflowOf(p: Pick<ProjectConfig, 'workflow'>): ResolvedWorkflow {
  return resolveWorkflow(p.workflow);
}

export interface FactoryConfig {
  home: string; // directory holding masna.yml, ledger.db and workspaces/
  deployment: Deployment;
  projects: ProjectConfig[];
  /** Model prices in USD per million tokens, over the shipped defaults (see pricesOf). */
  prices?: Record<string, Price>;
  /**
   * The factory's own GitHub App, written by `masna github-app create`. The key stays in a file
   * (keyFile, relative to home); MASNA_APP_ID and MASNA_APP_PRIVATE_KEY override both.
   */
  githubApp?: GitHubAppConfig;
  /** Your GitHub login (individual factory): whose PRs are "yours". Default: the App's owner, when a person. */
  githubLogin?: string;
  /** How much the factory runs at once, and how big each agent container is (defaults: WORKER_DEFAULTS). */
  workers?: Partial<WorkerSettings>;
  /** False stops the weekly rebuild of the agent images (`agent_updates: off`). Absent: on. */
  agentUpdates?: boolean;
}

export interface WorkerSettings {
  /** Quick jobs at once: judging, merging, outcome checks, Linear sync. */
  jobs: number;
  /** Agent containers at once: building and reviewing tasks. */
  agents: number;
  /** CPUs and memory (GB) each agent container may use. */
  containerCpus: number;
  containerMemoryGb: number;
}

export const TASKS_AT_ONCE_MAX = 16;
export const WORKER_DEFAULTS: WorkerSettings = { jobs: 4, agents: 1, containerCpus: 2, containerMemoryGb: 4 };
export const WORKER_LIMITS = { jobs: [1, 32], agents: [1, 16], containerCpus: [0.5, 64], containerMemoryGb: [1, 256] } as const;

export function workerSettings(cfg: Pick<FactoryConfig, 'workers'>): WorkerSettings {
  return { ...WORKER_DEFAULTS, ...(cfg.workers ?? {}) };
}

function parseWorkers(raw: any): Partial<WorkerSettings> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object') throw new Error('workers must be a mapping');
  const out: Partial<WorkerSettings> = {};
  const keys: [keyof WorkerSettings, string][] = [['jobs', 'jobs'], ['agents', 'agents'], ['containerCpus', 'container_cpus'], ['containerMemoryGb', 'container_memory_gb']];
  for (const [k, y] of keys) {
    if (raw[y] === undefined) continue;
    const v = Number(raw[y]);
    const [lo, hi] = WORKER_LIMITS[k];
    if (!Number.isFinite(v) || v < lo || v > hi || ((k === 'jobs' || k === 'agents') && !Number.isInteger(v))) throw new Error(`workers.${y} must be ${k === 'jobs' || k === 'agents' ? 'a whole number' : 'a number'} from ${lo} to ${hi}`);
    out[k] = v;
  }
  return out;
}

export interface GitHubAppConfig {
  appId: number;
  slug?: string;
  keyFile?: string;
  /** The account that owns the App (a person or an organisation), for links. */
  owner?: string;
  /** True when an organisation owns the App (its settings page lives under the organisation). */
  orgOwned?: boolean;
  htmlUrl?: string;
}

function parseGitHubApp(raw: any): GitHubAppConfig | undefined {
  if (raw === undefined || raw === null) return undefined;
  const appId = Number(raw.app_id);
  if (!Number.isInteger(appId) || appId <= 0) throw new Error('github_app.app_id must be the App\'s numeric id');
  if (raw.key_file !== undefined && (typeof raw.key_file !== 'string' || raw.key_file.includes('-----BEGIN'))) {
    throw new Error('github_app.key_file must be a path to the .pem file, never the key itself');
  }
  return {
    appId,
    ...(raw.slug ? { slug: String(raw.slug) } : {}),
    ...(raw.key_file ? { keyFile: String(raw.key_file) } : {}),
    ...(raw.owner ? { owner: String(raw.owner) } : {}),
    ...(raw.org_owned === true ? { orgOwned: true } : {}),
    ...(raw.html_url ? { htmlUrl: String(raw.html_url) } : {}),
  };
}

/** Shipped default prices, overridden by the config's `prices:`. */
export function pricesOf(cfg: Pick<FactoryConfig, 'prices'>): Record<string, Price> {
  return { ...DEFAULT_PRICES, ...(cfg.prices ?? {}) };
}

function parsePrices(raw: any): Record<string, Price> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('prices must map a model name to { input, output } (USD per million tokens)');
  const ok = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  const out: Record<string, Price> = {};
  for (const [model, v] of Object.entries<any>(raw)) {
    if (!v || !ok(v.input) || !ok(v.output)) throw new Error(`prices.${model} needs input and output: USD per million tokens, 0 or more`);
    out[model] = { input: v.input, output: v.output };
  }
  return out;
}

const ID_RE = /^[a-z0-9][a-z0-9-_]{0,62}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ENV_RE = /^[A-Z_][A-Z0-9_]*$/;

export function factoryHome(): string {
  return defaultHome();
}

export function loadConfig(home = factoryHome()): FactoryConfig {
  const file = configFile(home);
  const raw = fs.existsSync(file) ? (YAML.parse(fs.readFileSync(file, 'utf8')) ?? {}) : {};
  const deployment = (process.env.MASNA_DEPLOYMENT ?? raw.deployment ?? 'individual') as Deployment;
  if (deployment !== 'individual' && deployment !== 'team') throw new Error(`deployment must be individual or team, got "${deployment}"`);
  const projects: ProjectConfig[] = (raw.projects ?? []).map((p: any) => normalizeProject(p));
  const prices = parsePrices(raw.prices);
  const githubApp = parseGitHubApp(raw.github_app);
  const workers = parseWorkers(raw.workers);
  const updates = raw.agent_updates;
  if (![undefined, null, 'weekly', 'off', false].includes(updates)) throw new Error('agent_updates must be weekly or off');
  const githubLogin = raw.github_login === undefined || raw.github_login === null ? undefined : String(raw.github_login).trim();
  if (githubLogin !== undefined && !GITHUB_LOGIN.test(githubLogin)) throw new Error('github_login must be a GitHub username');
  return { home, deployment, projects, ...(prices ? { prices } : {}), ...(githubApp ? { githubApp } : {}), ...(workers && Object.keys(workers).length ? { workers } : {}), ...(githubLogin ? { githubLogin } : {}), ...(updates === 'off' || updates === false ? { agentUpdates: false } : {}) };
}

export function saveConfig(cfg: FactoryConfig): void {
  fs.mkdirSync(cfg.home, { recursive: true });
  const body = {
    deployment: cfg.deployment,
    projects: cfg.projects.map((p) => ({
      id: p.id,
      host: p.host,
      repo: p.repo,
      api_url: p.apiUrl,
      token_env: p.tokenEnv,
      ...(p.writeTokenEnv ? { write_token_env: p.writeTokenEnv } : {}),
      advisory_channel: p.advisoryChannel,
      policy_path: p.policyPath,
      ...(p.localPolicy ? { local_policy: p.localPolicy } : {}),
      mode: p.mode,
      ...(p.pipeline ? { pipeline: 'on' } : {}),
      ...(p.tasksAtOnce && p.tasksAtOnce > 1 ? { tasks_at_once: p.tasksAtOnce } : {}),
      ...(p.baseBranch ? { base_branch: p.baseBranch } : {}),
      ...(p.installBeforePlan ? { install_before_plan: true } : {}),
      ...(p.pushTokenEnv ? { push_token_env: p.pushTokenEnv } : {}),
      ...(p.allowUnprotectedBranch ? { allow_unprotected_branch: 'on' } : {}),
      ...(p.prs ? { prs: p.prs } : {}),
      ...(p.deleteBranch ? { delete_branch: 'on' } : {}),
      ...(p.githubLogin ? { github_login: p.githubLogin } : {}),
      ...(p.agent && Object.keys(p.agent).length
        ? {
            agent: {
              ...(p.agent.runner ? { runner: p.agent.runner } : {}),
              ...(p.agent.reviewer ? { reviewer: p.agent.reviewer } : {}),
              ...(p.agent.credentialEnv ? { credential_env: p.agent.credentialEnv } : {}),
              ...(p.agent.reviewerCredentialEnv ? { reviewer_credential_env: p.agent.reviewerCredentialEnv } : {}),
              ...(p.agent.stack ? { stack: p.agent.stack } : {}),
              ...(p.agent.baseImage ? { base_image: p.agent.baseImage } : {}),
              ...(p.agent.image ? { image: p.agent.image } : {}),
              ...(p.agent.timeoutMinutes ? { timeout_minutes: p.agent.timeoutMinutes } : {}),
            },
          }
        : {}),
      ...(p.board
        ? {
            board: {
              url: p.board.url,
              token_env: p.board.tokenEnv,
              states: Object.fromEntries(Object.entries(p.board.states).filter(([k, v]) => DEFAULT_BOARD_STATES[k as TaskState] !== v)),
              ...(p.board.restartReopened ? { restart_reopened: true } : {}),
            },
          }
        : {}),
      ...(p.linear
        ? {
            linear: {
              api_key_env: p.linear.apiKeyEnv,
              team: p.linear.team,
              label: p.linear.label,
              ...(p.linear.project ? { project: p.linear.project } : {}),
              ...(p.linear.issues === 'all' ? { issues: p.linear.issues } : {}),
              ...(p.linear.restartReopened ? { restart_reopened: true } : {}),
              ...(p.linear.subIssues ? { sub_issues: true } : {}),
              states: Object.fromEntries(Object.entries(p.linear.states).filter(([k, v]) => DEFAULT_LINEAR_STATES[k as TaskState] !== v)),
            },
          }
        : {}),
      ...(p.enforce && Object.keys(p.enforce).length
        ? {
            enforce: {
              ...(p.enforce.style ? { style: p.enforce.style } : {}),
              ...(p.enforce.identity ? { identity: p.enforce.identity } : {}),
              ...(p.enforce.appIdEnv ? { app_id_env: p.enforce.appIdEnv } : {}),
              ...(p.enforce.appKeyEnv ? { app_key_env: p.enforce.appKeyEnv } : {}),
              ...(p.enforce.tokenEnv ? { token_env: p.enforce.tokenEnv } : {}),
              ...(p.enforce.mergeMethod ? { merge_method: p.enforce.mergeMethod } : {}),
              ...(p.enforce.ciChecks?.length ? { ci_checks: p.enforce.ciChecks } : {}),
              ...(p.enforce.revert ? { revert: p.enforce.revert } : {}),
              ...(p.enforce.revertWatchHours !== undefined ? { revert_watch_hours: p.enforce.revertWatchHours } : {}),
            },
          }
        : {}),
      ...(serializeWorkflow(p.workflow) ? { workflow: serializeWorkflow(p.workflow) } : {}),
    })),
    ...(cfg.githubLogin ? { github_login: cfg.githubLogin } : {}),
    ...(cfg.agentUpdates === false ? { agent_updates: 'off' } : {}),
    ...(cfg.prices && Object.keys(cfg.prices).length ? { prices: cfg.prices } : {}),
    ...(cfg.workers && Object.keys(cfg.workers).length
      ? {
          workers: {
            ...(cfg.workers.jobs !== undefined ? { jobs: cfg.workers.jobs } : {}),
            ...(cfg.workers.agents !== undefined ? { agents: cfg.workers.agents } : {}),
            ...(cfg.workers.containerCpus !== undefined ? { container_cpus: cfg.workers.containerCpus } : {}),
            ...(cfg.workers.containerMemoryGb !== undefined ? { container_memory_gb: cfg.workers.containerMemoryGb } : {}),
          },
        }
      : {}),
    ...(cfg.githubApp
      ? {
          github_app: {
            app_id: cfg.githubApp.appId,
            ...(cfg.githubApp.slug ? { slug: cfg.githubApp.slug } : {}),
            ...(cfg.githubApp.owner ? { owner: cfg.githubApp.owner } : {}),
            ...(cfg.githubApp.orgOwned ? { org_owned: true } : {}),
            ...(cfg.githubApp.htmlUrl ? { html_url: cfg.githubApp.htmlUrl } : {}),
            ...(cfg.githubApp.keyFile ? { key_file: cfg.githubApp.keyFile } : {}),
          },
        }
      : {}),
  };
  fs.writeFileSync(
    configFile(cfg.home),
    '# Masna configuration. No secrets here: tokens are referenced by env var name.\n' +
      '# deployment: individual (one machine, SQLite) | team (shared Postgres service)\n' +
      YAML.stringify(body),
  );
}

/** Git's own rules for a ref name, so it is never read as an option, a range or a refspec. */
const isBranchName = (b: string) =>
  b.length <= 200 && /^[^\s~^:?*[\\\x00-\x1f]+$/.test(b) && !/^[-/.]|[/.]$|\.\.|\/\/|@\{|\/\.|\.lock(\/|$)/.test(b);

/** Where a project's work starts and merges. */
export const baseBranchOf = async (p: Pick<ProjectConfig, 'baseBranch'>, host: { getDefaultBranch(): Promise<string> }): Promise<string> =>
  p.baseBranch ?? host.getDefaultBranch();

const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

function normalizeProject(p: any): ProjectConfig {
  let workflow: WorkflowConfig | undefined;
  try {
    workflow = parseWorkflow(p.workflow);
  } catch (e) {
    throw new Error(`project ${p.id}: ${(e as Error).message}`);
  }
  const proj: ProjectConfig = {
    id: String(p.id ?? ''),
    host: p.host ?? 'github',
    repo: String(p.repo ?? ''),
    apiUrl: p.api_url ?? 'https://api.github.com',
    tokenEnv: p.token_env ?? 'GITHUB_TOKEN',
    writeTokenEnv: p.write_token_env,
    advisoryChannel: p.advisory_channel ?? 'comment',
    policyPath: p.policy_path ?? POLICY_PATH,
    localPolicy: p.local_policy,
    mode: p.mode ?? 'observe',
    pipeline: p.pipeline === true || p.pipeline === 'on',
    ...(p.tasks_at_once !== undefined ? { tasksAtOnce: p.tasks_at_once } : {}),
    ...(p.base_branch ? { baseBranch: String(p.base_branch).trim() } : {}),
    ...(p.install_before_plan === true ? { installBeforePlan: true } : {}),
    pushTokenEnv: p.push_token_env,
    ...(p.allow_unprotected_branch === true || p.allow_unprotected_branch === 'on' ? { allowUnprotectedBranch: true } : {}),
    ...(p.prs !== undefined ? { prs: p.prs } : {}),
    ...(p.delete_branch === true || p.delete_branch === 'on' ? { deleteBranch: true } : {}),
    ...(p.github_login ? { githubLogin: String(p.github_login).trim() } : {}),
    agent: p.agent
      ? {
          runner: p.agent.runner,
          reviewer: p.agent.reviewer,
          credentialEnv: p.agent.credential_env,
          reviewerCredentialEnv: p.agent.reviewer_credential_env,
          stack: p.agent.stack,
          baseImage: p.agent.base_image === undefined ? undefined : String(p.agent.base_image),
          image: p.agent.image,
          timeoutMinutes: p.agent.timeout_minutes === undefined ? undefined : Number(p.agent.timeout_minutes),
        }
      : undefined,
    board: p.board
      ? {
          url: String(p.board.url ?? ''),
          tokenEnv: String(p.board.token_env ?? BOARD_TOKEN_ENV),
          states: { ...DEFAULT_BOARD_STATES, ...(p.board.states ?? {}) },
          ...(p.board.restart_reopened === true ? { restartReopened: true } : {}),
        }
      : undefined,
    linear: p.linear
      ? {
          apiKeyEnv: String(p.linear.api_key_env ?? 'LINEAR_API_KEY'),
          team: String(p.linear.team ?? ''),
          label: String(p.linear.label ?? LINEAR_LABEL),
          ...(p.linear.project ? { project: String(p.linear.project) } : {}),
          ...(p.linear.issues !== undefined ? { issues: p.linear.issues } : {}),
          ...(p.linear.restart_reopened === true ? { restartReopened: true } : {}),
          ...(p.linear.sub_issues === true ? { subIssues: true } : {}),
          states: { ...DEFAULT_LINEAR_STATES, ...(p.linear.states ?? {}) },
        }
      : undefined,
    enforce: p.enforce
      ? {
          style: p.enforce.style,
          identity: p.enforce.identity,
          appIdEnv: p.enforce.app_id_env,
          appKeyEnv: p.enforce.app_key_env,
          tokenEnv: p.enforce.token_env,
          mergeMethod: p.enforce.merge_method,
          ciChecks: p.enforce.ci_checks === undefined ? undefined : [].concat(p.enforce.ci_checks).map(String),
          revert: p.enforce.revert,
          revertWatchHours: p.enforce.revert_watch_hours === undefined ? undefined : Number(p.enforce.revert_watch_hours),
        }
      : undefined,
  };
  if (workflow) proj.workflow = workflow;
  if (proj.enforce) for (const k of Object.keys(proj.enforce) as (keyof EnforceSettings)[]) if (proj.enforce[k] === undefined) delete proj.enforce[k];
  if (proj.agent) for (const k of Object.keys(proj.agent) as (keyof AgentSettings)[]) if (proj.agent[k] === undefined) delete proj.agent[k];
  validateProject(proj);
  return proj;
}

export function validateProject(p: ProjectConfig): void {
  if (p.githubLogin !== undefined && !GITHUB_LOGIN.test(p.githubLogin)) throw new Error(`project ${p.id}: github_login must be a GitHub username`);
  if (p.prs !== undefined && p.prs !== 'mine' && p.prs !== 'all') throw new Error(`project ${p.id}: prs must be mine|all`);
  if (!ID_RE.test(p.id)) throw new Error(`invalid project id "${p.id}" (lowercase letters, digits, - and _)`);
  if (p.host !== 'github') throw new Error(`project ${p.id}: unsupported host "${p.host}" (only github for now)`);
  if (!REPO_RE.test(p.repo)) throw new Error(`project ${p.id}: repo must look like owner/name, got "${p.repo}"`);
  if (!ENV_RE.test(p.tokenEnv)) throw new Error(`project ${p.id}: token_env must be an env var name, got "${p.tokenEnv}"`);
  if (p.writeTokenEnv && !ENV_RE.test(p.writeTokenEnv)) throw new Error(`project ${p.id}: write_token_env must be an env var name`);
  if (!/^https?:\/\//.test(p.apiUrl)) throw new Error(`project ${p.id}: api_url must be an http(s) URL`);
  if (!['comment', 'check_run'].includes(p.advisoryChannel)) throw new Error(`project ${p.id}: advisory_channel must be comment|check_run`);
  if (!['observe', 'advisory', 'enforce'].includes(p.mode)) throw new Error(`project ${p.id}: invalid mode "${p.mode}"`);
  if (p.baseBranch !== undefined && !isBranchName(p.baseBranch)) throw new Error(`project ${p.id}: base_branch must be a branch name, like develop or release/v2`);
  if (p.tasksAtOnce !== undefined && !(Number.isInteger(p.tasksAtOnce) && p.tasksAtOnce >= 1 && p.tasksAtOnce <= TASKS_AT_ONCE_MAX)) throw new Error(`project ${p.id}: tasks_at_once must be a whole number from 1 to ${TASKS_AT_ONCE_MAX}`);
  if (p.enforce) {
    const e = p.enforce;
    if (e.style && !['gate', 'reviews'].includes(e.style)) throw new Error(`project ${p.id}: enforce.style must be gate|reviews`);
    if (e.identity && !['app', 'token'].includes(e.identity)) throw new Error(`project ${p.id}: enforce.identity must be app|token`);
    if (e.mergeMethod && !['merge', 'squash', 'rebase'].includes(e.mergeMethod)) throw new Error(`project ${p.id}: enforce.merge_method must be merge|squash|rebase`);
    for (const v of [e.appIdEnv, e.appKeyEnv, e.tokenEnv]) if (v && !ENV_RE.test(v)) throw new Error(`project ${p.id}: enforce credentials must be env var names, got "${v.slice(0, 12)}…"`);
    if (e.identity === 'token' && !e.tokenEnv) throw new Error(`project ${p.id}: enforce.identity token needs enforce.token_env`);
    if (e.ciChecks && !e.ciChecks.every((c) => typeof c === 'string' && c.trim())) throw new Error(`project ${p.id}: enforce.ci_checks must be check names`);
    if (e.revert && !['auto', 'ask', 'off'].includes(e.revert)) throw new Error(`project ${p.id}: enforce.revert must be auto|ask|off`);
    if (e.revertWatchHours !== undefined && !(Number.isFinite(e.revertWatchHours) && e.revertWatchHours > 0)) throw new Error(`project ${p.id}: enforce.revert_watch_hours must be a positive number of hours`);
    if (e.ciChecks?.includes(GATE_CHECK)) throw new Error(`project ${p.id}: enforce.ci_checks cannot list ${GATE_CHECK}: it is Masna's own check, and it would wait for itself`);
  }
  // pipeline: on needs a way to push: the factory's GitHub App, or push_token_env. Doctor checks which (it knows the env).
  if (p.pushTokenEnv && !ENV_RE.test(p.pushTokenEnv)) throw new Error(`project ${p.id}: push_token_env must be an env var name`);
  if (p.agent) {
    for (const k of ['runner', 'reviewer'] as const) {
      const v = p.agent[k];
      if (v && !isAgentKind(v)) throw new Error(`project ${p.id}: agent.${k} must be ${AGENT_KINDS.join('|')}`);
    }
    for (const k of ['credentialEnv', 'reviewerCredentialEnv'] as const) {
      const v = p.agent[k];
      if (v && !ENV_RE.test(v)) throw new Error(`project ${p.id}: agent credential must be an env var name`);
    }
    if (p.agent.timeoutMinutes !== undefined && !(p.agent.timeoutMinutes > 0)) throw new Error(`project ${p.id}: agent.timeout_minutes must be positive`);
    if (p.agent.stack !== undefined && !isStack(p.agent.stack)) throw new Error(`project ${p.id}: agent.stack must be one of ${STACK_NAMES.join(', ')}`);
    if (p.agent.stack && p.agent.baseImage) throw new Error(`project ${p.id}: set agent.stack or agent.base_image, not both`);
    if (p.agent.baseImage) {
      const problem = baseImageProblem(p.agent.baseImage);
      if (problem) throw new Error(`project ${p.id}: agent.base_image ${problem}`);
    }
  }
  if (p.board) {
    if (p.linear) throw new Error(`project ${p.id}: set linear or board, not both`);
    if (!parseBoardUrl(p.board.url)) throw new Error(`project ${p.id}: board.url must be a project address, like https://github.com/users/NAME/projects/1`);
    if (!ENV_RE.test(p.board.tokenEnv)) throw new Error(`project ${p.id}: board.token_env must be an env var name`);
    for (const k of Object.keys(p.board.states)) if (!TASK_STATES.includes(k as TaskState)) throw new Error(`project ${p.id}: board.states has unknown state "${k}"`);
  }
  if (p.linear) {
    if (!p.linear.team) throw new Error(`project ${p.id}: linear.team is required (the Linear team key)`);
    if (!ENV_RE.test(p.linear.apiKeyEnv)) throw new Error(`project ${p.id}: linear.api_key_env must be an env var name`);
    if (p.linear.issues !== undefined && p.linear.issues !== 'mine' && p.linear.issues !== 'all') throw new Error(`project ${p.id}: linear.issues must be mine|all`);
    for (const k of Object.keys(p.linear.states)) if (!TASK_STATES.includes(k as TaskState)) throw new Error(`project ${p.id}: linear.states has unknown state "${k}"`);
  }
  try {
    validateWorkflow(p.workflow);
  } catch (e) {
    if (e instanceof WorkflowError) throw new Error(`project ${p.id}: ${e.message}`);
    throw e;
  }
  // Advisory mode writes with the factory's GitHub App, or with write_token_env when there is
  // no App. Which one is there is checked at run time (doctor, the dashboard's warnings).
}

export function getProject(cfg: FactoryConfig, id: string): ProjectConfig {
  const p = cfg.projects.find((x) => x.id === id);
  if (!p) throw new Error(`unknown project "${id}". Registered: ${cfg.projects.map((x) => x.id).join(', ') || '(none)'}`);
  return p;
}

/** Per-project scratch directory (future: checkouts, agent sandboxes, artifacts). */
export function projectWorkspace(cfg: FactoryConfig, id: string): string {
  const dir = path.join(cfg.home, 'workspaces', id);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export interface ServeSettings {
  host: string;
  port: number;
  pollSeconds: number; // 0 disables polling
  dashboardPassword?: string;
  webhookSecret?: string;
  /** Running in Masna's Docker image: listening on 0.0.0.0 there is the container's own network; the port is published on the host's 127.0.0.1. */
  inContainer?: boolean;
}

/** Checks a deployment is safe to start; returns problems (empty = ok). */
export function checkDeployment(cfg: FactoryConfig, s: ServeSettings, dbKind: 'sqlite' | 'postgres'): string[] {
  const problems: string[] = [];
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(s.host);
  if (cfg.deployment === 'team') {
    if (dbKind !== 'postgres') problems.push('team deployment needs a shared Postgres database: set MASNA_DATABASE_URL');
    if (!s.dashboardPassword) problems.push('team deployment needs MASNA_DASHBOARD_PASSWORD (dashboard login)');
    if (!s.webhookSecret) problems.push('team deployment needs MASNA_WEBHOOK_SECRET (GitHub webhook signature)');
    const piped = cfg.projects.filter((p) => p.pipeline).map((p) => p.id);
    if (piped.length) problems.push(`the task pipeline runs in individual deployments only for now; turn pipeline off for: ${piped.join(', ')}`);
  } else if (!loopback && !s.dashboardPassword && !s.inContainer) {
    problems.push(`individual deployment listening on ${s.host} (not loopback) needs MASNA_DASHBOARD_PASSWORD`);
  }
  return problems;
}

/** Whose PRs this project works on, with the deployment's default. */
export function prScope(cfg: Pick<FactoryConfig, 'deployment'>, p: Pick<ProjectConfig, 'prs'>): 'mine' | 'all' {
  return p.prs ?? (cfg.deployment === 'individual' ? 'mine' : 'all');
}

/** Your GitHub login: set in masna.yml, else the owner of a person-owned App. */
export function yourLogin(cfg: Pick<FactoryConfig, 'githubLogin' | 'githubApp'>, p?: Pick<ProjectConfig, 'githubLogin'>): string | null {
  return p?.githubLogin ?? cfg.githubLogin ?? (cfg.githubApp?.owner && !cfg.githubApp.orgOwned ? cfg.githubApp.owner : null);
}
