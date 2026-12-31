// A project's workflow: which stages its work goes through, and how each behaves.
//
// A workflow is a preset plus the settings a developer changed on top of it. Presets are named
// sets of defaults; the stages come from a fixed catalogue, so a workflow can be adjusted but
// not assembled from scratch. Some stages cannot be switched off by any workflow (the merge
// check, the approvers the repo policy names): those are guardrails, listed in STAGES with why.
//
// Standard is the pipeline the factory ran before workflows existed, plus fixing failing CI on its
// own PRs (ci_fix_rounds), and every project without a `workflow:` entry gets it.

import crypto from 'node:crypto';
import { AGENT_EFFORTS, isAgentKind, type AgentKind } from '../agents/kinds.ts';
import { BUILTIN_LENSES } from '../lens-names.ts';
import type { Tier } from '../types.ts';

export const PRESETS = ['standard', 'careful', 'fast', 'review-only'] as const;
export type PresetName = (typeof PRESETS)[number];

/** Review severities: P1 is the lowest (a nitpick), P5 the highest (critical). */
export const SEVERITIES = [1, 2, 3, 4, 5] as const;
export type Severity = (typeof SEVERITIES)[number];
export const SEVERITY_NAMES: Record<Severity, string> = { 1: 'nitpick', 2: 'minor', 3: 'normal', 4: 'major', 5: 'critical' };
export const severityLabel = (s: Severity): string => `P${s} ${SEVERITY_NAMES[s]}`;

export type PlanApproval = 'always' | 'skip-low-risk';
/**
 * How a task gets its plan. write: an agent writes one and it is approved. task: the task's own text is
 * the plan; a quick read lists its files, steps and tests, and it waits only when an approver rule covers
 * those files or the task and the code disagree. off: straight to the build, with no agent run before it.
 */
export const PLAN_MODES = ['write', 'task', 'off'] as const;
export type PlanMode = (typeof PLAN_MODES)[number];
export type ReviewMode = 'off' | 'single' | 'debate';
/**
 * Tests written before the code. same-agent: the builder is asked to write them first (nothing enforces
 * it). separate: another agent writes them, Masna checks they fail, then locks them. hidden: separate,
 * plus tests the builder never sees.
 */
export const TEST_FIRST_MODES = ['off', 'same-agent', 'separate', 'hidden'] as const;
export type TestFirstMode = (typeof TEST_FIRST_MODES)[number];
/** Whether a separate agent writes the tests and they are locked. */
export const locksTests = (mode: TestFirstMode): boolean => mode === 'separate' || mode === 'hidden';

/** Which specialists a workflow adds at each risk level, and the ones you described yourself. */
export type Specialists = Partial<Record<Tier, string[]>> & { custom?: Record<string, string> };

export interface WorkflowSettings {
  /** The task path: plan, approve, build, review and fix, then a PR. Off in Review only. */
  buildTasks: boolean;
  /** Whether a plan is written, read from the task, or skipped. */
  planMode: PlanMode;
  /** When a person approves a written plan. Paths with approvers in the repo policy always wait for them. */
  planApproval: PlanApproval;
  /** One reviewer, or a reviewer and a challenger from the other vendor that argue before anything counts. */
  review: ReviewMode;
  /** The challenger's agent; null means the other one from the reviewer. */
  challenger: AgentKind | null;
  /** Who writes the tests before the code, and whether the builder can see and change them. */
  testFirst: TestFirstMode;
  /** You approve the new tests before anything is built (needs a separate test writer). */
  testApproval: boolean;
  /** Deleting, editing or skipping an existing test blocks, unless the approved plan said so. */
  guardTests: boolean;
  /** Fix rounds after a blocking review before the task stops as Stuck. Retry grants this many again. */
  fixRounds: number;
  /** The lowest severity that blocks: 4 means P4 and P5 block, 5 means only P5. */
  blockAt: Severity;
  /** The visual check: opens the changed screens before the review (the repo policy still has to set it up). */
  screenshots: boolean;
  /** Run the repository's own CI jobs (GitHub Actions, with act) on this machine before the PR opens. */
  localCi: boolean;
  /** Shared memory: agents get the notes about the repo, and a merged task that taught something adds to them. */
  memory: boolean;
  /** New notes come as a pull request to .masna/memory.md instead of applying at once with Undo. */
  memoryPr: boolean;
  /** After a factory PR opens, check review comments on it against the code, fix what is real and reply. */
  fixPrComments: boolean;
  /** When CI fails on a factory PR, rounds of reading the failed log and pushing a fix before a person takes over. 0 is off. */
  ciFixRounds: number;
  /** Also fix failing CI on PRs you open yourself, pushing the fix onto your branch (never anyone else's). */
  fixOwnPrCi: boolean;
  /** Review the PRs you open yourself, not only the ones the factory writes. */
  reviewOwnPrs: boolean;
  /** Changes bigger than this many changed lines are marked too big to review; null means no limit. */
  maxReviewLines: number | null;
  /** The most tests Masna runs for the reviewers in one review round, shared by all of them; 0 is off. */
  reviewTests: number;
  /** A task that has cost this much (USD) starts no new agent until a person resumes it; null means no limit. */
  maxTaskCost: number | null;
  /** The model each agent step runs on. A step left out uses `default`, then its agent's own default. */
  models: StepModels;
  /** How hard each step's model thinks. A step left out uses `default`, then its agent's own default. */
  efforts: StepEfforts;
  /** Specialists run in every review round, not only the first one that reaches them. */
  specialistsEveryRound: boolean;
  /** Specialist reviewers added on top of what the repo policy asks for. */
  specialists: Specialists;
  /** Pages the planner and reviewers may open: the trusted sites (and web_sites), or any site. */
  webAccess: 'trusted' | 'any';
  /** Sites added to the trusted ones: example.com, or *.example.com for its subdomains. */
  webSites: string[];
}

/** Agent steps that can each run on their own model. */
export const MODEL_STEPS = ['plan', 'tests', 'build', 'review', 'specialists', 'challenge', 'fix', 'pr_comments', 'ci_fix', 'conflict'] as const;
export type ModelStep = (typeof MODEL_STEPS)[number];
export const MODEL_STEP_NAMES: Record<ModelStep, string> = {
  plan: 'Plan',
  tests: 'Write tests',
  build: 'Build',
  review: 'Review',
  specialists: 'Specialist reviewers',
  challenge: 'Challenge the review',
  fix: 'Fix review findings',
  pr_comments: 'Fix PR comments',
  ci_fix: 'Fix failing CI',
  conflict: 'Resolve conflicts',
};
/**
 * Models the dashboard offers per agent. Any other name the agent understands can still be typed in
 * (Codex models are always typed: its list changes too often to ship).
 * OpenCode's are a few starting points: `opencode-go/` is the Go subscription, `opencode/` pay per token or free.
 */
export const MODEL_CHOICES: Record<AgentKind, { id: string; name: string }[]> = {
  'claude-code': [
    { id: 'claude-opus-5-6', name: 'Opus 5.6' },
    { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6' },
    { id: 'claude-haiku-5-5', name: 'Haiku 5.5' },
    { id: 'claude-fable-5-2', name: 'Fable 5.2' },
    { id: 'claude-opus-5-5', name: 'Opus 5.5' },
    { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5' },
  ],
  codex: [],
  opencode: [
    { id: 'opencode-go/kimi-k3', name: 'Kimi K3 (Go)' },
    { id: 'opencode-go/glm-5.3', name: 'GLM 5.3 (Go)' },
    { id: 'opencode-go/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash (Go)' },
    { id: 'opencode/claude-sonnet-5-6', name: 'Sonnet 5.6 (Zen)' },
    { id: 'opencode/gpt-6.1-sol', name: 'GPT 6.1 Sol (Zen)' },
    { id: 'opencode/deepseek-v4.1-flash-free', name: 'DeepSeek V4.1 Flash (free, no training)' },
    { id: 'opencode/mimo-v2.6-flash-free', name: 'MiMo V2.6 Flash (free)' },
    { id: 'opencode/big-pickle', name: 'Big Pickle (free, may train on your code)' },
  ],
};

/** `default` plus a model per step; every value is a model name the step's agent understands. */
export type StepModels = Partial<Record<ModelStep | 'default', string>>;

/** `default` plus an effort level per step, such as `high`. */
export type StepEfforts = Partial<Record<ModelStep | 'default', string>>;

const EFFORT_RE = /^[a-z]{2,16}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\/\[\]-]{0,79}$/;
const CLAUDE_ALIAS_RE = /^(default|best|opus|sonnet|haiku|fable|opusplan)(\[[a-z0-9]+\])?$/i;

/** Which agent understands a model name: OpenCode takes provider/model, Claude Code claude-* names and its aliases, Codex the rest. */
export function modelAgent(model: string): AgentKind {
  if (model.includes('/') || model === 'opencode') return 'opencode';
  return /^claude-/i.test(model) || CLAUDE_ALIAS_RE.test(model) ? 'claude-code' : 'codex';
}

/** Whether these settings ever run this step. */
export function stepRuns(s: WorkflowSettings, step: ModelStep): boolean {
  const task = s.buildTasks;
  const review = s.review !== 'off';
  if (step === 'plan') return task && s.planMode !== 'off';
  if (step === 'build' || step === 'conflict') return task;
  if (step === 'tests') return task && locksTests(s.testFirst);
  if (step === 'review') return review && (task || s.reviewOwnPrs);
  // With no model of their own they run as the Review step does, so there is nothing more to check.
  if (step === 'specialists') return Boolean(s.models?.specialists) && stepRuns(s, 'review');
  if (step === 'challenge') return s.review === 'debate' && (task || s.reviewOwnPrs);
  if (step === 'fix') return task && review && s.fixRounds > 0;
  if (step === 'pr_comments') return task && s.fixPrComments;
  return s.ciFixRounds > 0 && (task || s.fixOwnPrCi);
}

/**
 * The model a step runs on with this agent: the step's own pick, else `default`, as long as the agent
 * understands it. Null means no flag, so the agent uses its own default.
 */
export function modelFor(models: StepModels | undefined, step: ModelStep, agent: AgentKind): string | null {
  for (const m of [models?.[step], models?.default]) if (m && !isAgentKind(m) && modelAgent(m) === agent) return m;
  return null;
}

/**
 * The effort a step asks of this agent: its own pick, else `default` when every model of the agent takes
 * that level. Null means no flag. OpenCode takes none.
 */
export function effortFor(efforts: StepEfforts | undefined, step: ModelStep, agent: AgentKind): string | null {
  if (agent === 'opencode') return null;
  const own = efforts?.[step];
  if (own) return own;
  const def = efforts?.default;
  return def && AGENT_EFFORTS[agent].includes(def) ? def : null;
}

/** Equal settings values, objects and lists included (models, specialists). */
export function sameSetting(a: unknown, b: unknown): boolean {
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).filter((k) => (a as any)[k] !== undefined).sort();
    const kb = Object.keys(b).filter((k) => (b as any)[k] !== undefined).sort();
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && sameSetting((a as any)[k], (b as any)[k]));
  }
  return a === b;
}

/** Checks a `models:` mapping and returns it with empty entries dropped. */
export function checkModels(v: unknown): StepModels {
  if (v === null || v === undefined) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw new WorkflowError(`workflow models must map a step (default, ${MODEL_STEPS.join(', ')}) to a model name`);
  const out: StepModels = {};
  for (const [k, m] of Object.entries(v)) {
    if (k !== 'default' && !(MODEL_STEPS as readonly string[]).includes(k)) throw new WorkflowError(`workflow models.${k} is not an agent step (known: default, ${MODEL_STEPS.join(', ')})`);
    if (m === null || m === undefined || m === '') continue;
    if (typeof m !== 'string' || !MODEL_RE.test(m.trim())) throw new WorkflowError(`workflow models.${k} must be a model name such as claude-sonnet-5-5`);
    out[k as ModelStep] = m.trim();
  }
  return out;
}

export const CUSTOM_SPECIALISTS_MAX = 10;
const SPECIALIST_NAME_RE = /^[A-Za-z][A-Za-z0-9 _-]{0,39}$/;
// "General" is what the main reviewer's findings are labelled; the rest would clash with object keys.
const RESERVED = ['general', 'constructor', 'prototype'];
const RISK_LEVELS: readonly Tier[] = ['high', 'medium', 'low'];

/** Checks an `efforts:` mapping and returns it with empty entries dropped. */
export function checkEfforts(v: unknown): StepEfforts {
  if (v === null || v === undefined) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw new WorkflowError(`workflow efforts must map a step (default, ${MODEL_STEPS.join(', ')}) to a level such as high`);
  const out: StepEfforts = {};
  for (const [k, e] of Object.entries(v)) {
    if (k !== 'default' && !(MODEL_STEPS as readonly string[]).includes(k)) throw new WorkflowError(`workflow efforts.${k} is not an agent step (known: default, ${MODEL_STEPS.join(', ')})`);
    if (e === null || e === undefined || e === '') continue;
    if (typeof e !== 'string' || !EFFORT_RE.test(e.trim())) throw new WorkflowError(`workflow efforts.${k} must be a level such as low, medium or high`);
    out[k as ModelStep] = e.trim();
  }
  return out;
}

/** Checks a `specialists:` mapping and returns it in one order, with empty entries dropped. */
export function checkSpecialists(v: unknown): Specialists {
  if (v === null || v === undefined) return {};
  const isMap = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
  if (!isMap(v)) throw new WorkflowError(`workflow specialists must map a risk level (${RISK_LEVELS.join(', ')}) to a list of specialists`);
  for (const k of Object.keys(v)) if (k !== 'custom' && !(RISK_LEVELS as readonly string[]).includes(k)) throw new WorkflowError(`workflow specialists.${k} is not known (use ${RISK_LEVELS.join(', ')} or custom)`);
  if (v.custom !== undefined && v.custom !== null && !isMap(v.custom)) throw new WorkflowError('workflow specialists.custom must map a name to what it looks for');
  const own = Object.entries((v.custom ?? {}) as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  if (own.length > CUSTOM_SPECIALISTS_MAX) throw new WorkflowError(`workflow specialists.custom takes at most ${CUSTOM_SPECIALISTS_MAX} of your own`);
  const builtin = Object.keys(BUILTIN_LENSES);
  const taken = [...builtin, ...Object.values(BUILTIN_LENSES).map((l) => l.name), ...RESERVED].map((n) => n.toLowerCase());
  const custom: Record<string, string> = {};
  for (const [name, focus] of own) {
    if (!SPECIALIST_NAME_RE.test(name)) throw new WorkflowError(`workflow specialists.custom.${name}: a name is letters, numbers, spaces, - or _, up to 40, starting with a letter`);
    if (taken.includes(name.toLowerCase())) throw new WorkflowError(`workflow specialists.custom.${name}: that name is taken; pick another`);
    if (typeof focus !== 'string' || !focus.trim()) throw new WorkflowError(`workflow specialists.custom.${name} needs a line saying what to look for`);
    custom[name] = focus.trim().slice(0, 2000);
  }
  const order = [...builtin, ...Object.keys(custom)];
  const out: Specialists = {};
  for (const level of RISK_LEVELS) {
    const list = v[level];
    if (list === undefined || list === null) continue;
    if (!Array.isArray(list)) throw new WorkflowError(`workflow specialists.${level} must be a list`);
    const unknown = list.find((n) => !order.includes(n as string));
    if (unknown !== undefined) throw new WorkflowError(`workflow specialists.${level}: no specialist "${String(unknown)}" (built in: ${builtin.join(', ')}; add your own under custom)`);
    if (list.length) out[level] = order.filter((n) => list.includes(n));
  }
  if (Object.keys(custom).length) out.custom = custom;
  return out;
}

export const FIX_ROUNDS_MAX = 5;
export const REVIEW_TESTS_MAX = 10;
export const REVIEW_LINES_MAX = 100_000;
const TASK_COST_MAX = 10_000;

const STANDARD: WorkflowSettings = {
  buildTasks: true,
  planMode: 'write',
  planApproval: 'always',
  review: 'single',
  challenger: null,
  testFirst: 'off',
  testApproval: false,
  guardTests: true,
  fixRounds: 2,
  blockAt: 4,
  screenshots: true,
  localCi: false,
  memory: true,
  memoryPr: false,
  fixPrComments: false,
  ciFixRounds: 2,
  fixOwnPrCi: false,
  reviewOwnPrs: false,
  maxReviewLines: null,
  reviewTests: 3,
  maxTaskCost: 10,
  models: {},
  efforts: {},
  specialistsEveryRound: false,
  specialists: {},
  webAccess: 'trusted',
  webSites: [],
};

export const PRESET_SETTINGS: Record<PresetName, WorkflowSettings> = {
  standard: STANDARD,
  careful: { ...STANDARD, review: 'debate', testFirst: 'separate', fixRounds: 3, fixPrComments: true, ciFixRounds: 3, localCi: true },
  fast: { ...STANDARD, planApproval: 'skip-low-risk', fixRounds: 1, blockAt: 5, screenshots: false, ciFixRounds: 1 },
  'review-only': { ...STANDARD, buildTasks: false, review: 'debate', fixRounds: 0, screenshots: false, reviewOwnPrs: true, ciFixRounds: 0 },
};

export const PRESET_INFO: Record<PresetName, { name: string; summary: string }> = {
  standard: { name: 'Standard', summary: 'Plan, your approval, build, one review, up to 2 fix rounds, then a PR. Failing CI gets up to 2 fix rounds.' },
  careful: { name: 'Careful', summary: 'Tests written first and locked, two reviewers that argue, the repo\'s CI run locally before the PR, up to 3 fix rounds, fixes for review comments on the PR, and up to 3 for failing CI.' },
  fast: { name: 'Fast', summary: 'Low-risk plans start without waiting for you, one fix round, only critical findings block, one round for failing CI.' },
  'review-only': { name: 'Review only', summary: 'No building: Masna reviews the pull requests you open yourself.' },
};

/** How a project's workflow is stored: a preset and the settings changed on top of it. */
export interface WorkflowConfig {
  preset: PresetName;
  overrides: Partial<WorkflowSettings>;
}

export interface ResolvedWorkflow {
  preset: PresetName;
  settings: WorkflowSettings;
  /** Settings that differ from the preset. */
  customized: (keyof WorkflowSettings)[];
  /** Short hash of the preset and settings: tasks record it, so runs compare like with like. */
  hash: string;
}

export const SETTING_KEYS = Object.keys(STANDARD) as (keyof WorkflowSettings)[];

/** masna.yml spelling of each setting. */
export const YAML_KEYS: Record<keyof WorkflowSettings, string> = {
  buildTasks: 'build_tasks',
  planMode: 'plan',
  planApproval: 'plan_approval',
  review: 'review',
  challenger: 'challenger',
  testFirst: 'test_first',
  testApproval: 'test_approval',
  guardTests: 'guard_tests',
  fixRounds: 'fix_rounds',
  blockAt: 'block_at',
  screenshots: 'screenshots',
  localCi: 'local_ci',
  memory: 'memory',
  memoryPr: 'memory_pr',
  fixPrComments: 'fix_pr_comments',
  ciFixRounds: 'ci_fix_rounds',
  fixOwnPrCi: 'fix_own_pr_ci',
  reviewOwnPrs: 'review_own_prs',
  maxReviewLines: 'max_review_lines',
  reviewTests: 'review_tests',
  maxTaskCost: 'max_task_cost',
  models: 'models',
  efforts: 'efforts',
  specialistsEveryRound: 'specialists_every_round',
  specialists: 'specialists',
  webAccess: 'web_access',
  webSites: 'web_sites',
};

export class WorkflowError extends Error {}

const isPreset = (v: unknown): v is PresetName => typeof v === 'string' && (PRESETS as readonly string[]).includes(v);

/** Checks one setting's value and returns it in its stored form. Throws WorkflowError naming the setting. */
export function checkSetting<K extends keyof WorkflowSettings>(key: K, v: unknown): WorkflowSettings[K] {
  const bad = (what: string): never => {
    throw new WorkflowError(`workflow ${YAML_KEYS[key]} must be ${what}`);
  };
  switch (key) {
    case 'buildTasks':
    case 'screenshots':
    case 'localCi':
    case 'memory':
    case 'memoryPr':
    case 'fixPrComments':
    case 'fixOwnPrCi':
    case 'reviewOwnPrs':
    case 'testApproval':
    case 'guardTests':
    case 'specialistsEveryRound':
      if (v === 'on') return true as WorkflowSettings[K];
      if (v === 'off') return false as WorkflowSettings[K];
      if (typeof v !== 'boolean') bad('on or off');
      return v as WorkflowSettings[K];
    case 'testFirst':
      // YAML reads a bare `off` as false in some versions.
      if (v === false) return 'off' as WorkflowSettings[K];
      if (!(TEST_FIRST_MODES as readonly unknown[]).includes(v)) bad(TEST_FIRST_MODES.join(', '));
      return v as WorkflowSettings[K];
    case 'planMode':
      // YAML reads a bare `off` as false in some versions.
      if (v === false) return 'off' as WorkflowSettings[K];
      if (!(PLAN_MODES as readonly unknown[]).includes(v)) bad(PLAN_MODES.join(', '));
      return v as WorkflowSettings[K];
    case 'planApproval':
      if (v !== 'always' && v !== 'skip-low-risk') bad('always or skip-low-risk');
      return v as WorkflowSettings[K];
    case 'review':
      if (v !== 'off' && v !== 'single' && v !== 'debate') bad('off, single or debate');
      return v as WorkflowSettings[K];
    case 'challenger':
      if (v !== null && !isAgentKind(v)) bad('claude-code, codex or opencode (or empty for the default: a different one from the reviewer)');
      return v as WorkflowSettings[K];
    case 'fixRounds':
    case 'ciFixRounds': {
      const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > FIX_ROUNDS_MAX) bad(`a whole number from 0 to ${FIX_ROUNDS_MAX}`);
      return n as WorkflowSettings[K];
    }
    case 'reviewTests': {
      const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > REVIEW_TESTS_MAX) bad(`a whole number from 0 to ${REVIEW_TESTS_MAX}`);
      return n as WorkflowSettings[K];
    }
    case 'blockAt': {
      const n = typeof v === 'string' ? Number(v.replace(/^p/i, '')) : v;
      if (n !== 3 && n !== 4 && n !== 5) bad('P3, P4 or P5 (the lowest severity that blocks)');
      return n as WorkflowSettings[K];
    }
    case 'maxReviewLines': {
      if (v === null) return null as WorkflowSettings[K];
      const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > REVIEW_LINES_MAX) bad(`a whole number of lines from 1 to ${REVIEW_LINES_MAX}, or empty for no limit`);
      return n as WorkflowSettings[K];
    }
    case 'maxTaskCost': {
      if (v === null) return null as WorkflowSettings[K];
      const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
      if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n > TASK_COST_MAX) bad(`an amount in USD up to ${TASK_COST_MAX}, or empty for no limit`);
      return n as WorkflowSettings[K];
    }
    case 'models':
      return checkModels(v) as WorkflowSettings[K];
    case 'efforts':
      return checkEfforts(v) as WorkflowSettings[K];
    case 'specialists':
      return checkSpecialists(v) as WorkflowSettings[K];
    case 'webAccess':
      if (v !== 'trusted' && v !== 'any') bad('trusted or any');
      return v as WorkflowSettings[K];
    case 'webSites': {
      const list = typeof v === 'string' ? v.split(/[\s,]+/) : v === null ? [] : v;
      if (!Array.isArray(list) || list.some((x) => typeof x !== 'string')) bad('a list of sites');
      const sites = [...new Set((list as string[]).map((x) => x.trim().toLowerCase()).filter(Boolean))];
      // A whole ending (*.com) would be any site under another name.
      const wrong = sites.find((x) => !/^(\*\.)?([a-z0-9-]+\.)+[a-z]{2,}$/.test(x));
      if (wrong) bad(`site names such as docs.example.com or *.example.com ("${wrong}" is not one; for every site set web_access to any)`);
      return sites as WorkflowSettings[K];
    }
  }
  throw new WorkflowError(`unknown workflow setting ${String(key)}`);
}

/** Settings that make no sense together. Returns the problems (empty = fine). */
export function workflowProblems(s: WorkflowSettings): string[] {
  const out: string[] = [];
  if (!s.buildTasks && !s.reviewOwnPrs && !s.fixOwnPrCi) out.push('the workflow does nothing: turn on building tasks or reviewing your own PRs');
  if (s.reviewOwnPrs && s.review === 'off') out.push('reviewing your own PRs needs review on');
  if (!s.buildTasks && s.fixPrComments) out.push('fixing PR comments works on PRs Masna opened, so it needs building tasks on');
  if (s.review === 'off' && s.fixPrComments) out.push('fixing PR comments needs review on, to check the fixes');
  if (!s.buildTasks && !s.fixOwnPrCi && s.ciFixRounds > 0) out.push('fixing failing CI needs building tasks on, or fixing CI on your own PRs: set CI fix rounds to 0');
  if (s.fixOwnPrCi && s.ciFixRounds === 0) out.push('fixing CI on your own PRs needs CI fix rounds above 0');
  if (!s.buildTasks && s.localCi) out.push('local CI runs on what Masna builds, so it needs building tasks on');
  if (s.testApproval && !locksTests(s.testFirst)) out.push('approving tests needs a separate test writer: set test_first to separate or hidden');
  if (s.review === 'off' && s.fixRounds > 0) out.push('fix rounds need review on: set fix rounds to 0 or turn review on');
  return out;
}

/** The workflow a project runs: its preset with its overrides on top. */
export function resolveWorkflow(w: WorkflowConfig | undefined): ResolvedWorkflow {
  const preset = w?.preset ?? 'standard';
  const base = PRESET_SETTINGS[preset];
  const settings: WorkflowSettings = { ...base, ...(w?.overrides ?? {}) };
  const customized = SETTING_KEYS.filter((k) => !sameSetting(settings[k], base[k]));
  return { preset, settings, customized, hash: workflowHash(preset, settings) };
}

export function workflowHash(preset: PresetName, s: WorkflowSettings): string {
  // Settings at their empty value are left out, so a workflow's hash stays the same when a new setting arrives.
  const empty = (v: object | undefined) => !Object.keys(v ?? {}).length;
  const unset = (k: keyof WorkflowSettings) =>
    ((k === 'models' || k === 'efforts' || k === 'specialists') && empty(s[k])) || (k === 'testFirst' && s[k] === 'off') || (k === 'planMode' && s[k] === 'write') || (k === 'testApproval' && !s[k]) || (k === 'guardTests' && s[k]) || (k === 'specialistsEveryRound' && !s[k]) || (k === 'webAccess' && s[k] === 'trusted') || (k === 'webSites' && !s.webSites.length) || (k === 'memoryPr' && !s[k]) || (k === 'reviewTests' && s[k] === 3);
  const keys = SETTING_KEYS.filter((k) => !unset(k));
  const canonical = JSON.stringify([preset, ...keys.map((k) => [k, k === 'models' || k === 'efforts' ? Object.fromEntries(Object.entries(s[k]).sort()) : k === 'specialists' ? checkSpecialists(s.specialists) : s[k]])]);
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 12);
}

/** One task's own choice of who writes its tests first, on top of the project's workflow. */
export function withTestFirst(w: ResolvedWorkflow, mode: unknown): ResolvedWorkflow {
  if (mode === undefined || mode === null || mode === '') return w;
  const testFirst = checkSetting('testFirst', mode);
  return forTask(w, { testFirst, testApproval: w.settings.testApproval && locksTests(testFirst) });
}

/** One task's own choice of how it gets its plan, on top of the project's workflow. */
export function withPlanMode(w: ResolvedWorkflow, mode: unknown): ResolvedWorkflow {
  if (mode === undefined || mode === null || mode === '') return w;
  return forTask(w, { planMode: checkSetting('planMode', mode) });
}

function forTask(w: ResolvedWorkflow, own: Partial<WorkflowSettings>): ResolvedWorkflow {
  const settings = { ...w.settings, ...own };
  const base = PRESET_SETTINGS[w.preset];
  return { preset: w.preset, settings, customized: SETTING_KEYS.filter((k) => !sameSetting(settings[k], base[k])), hash: workflowHash(w.preset, settings) };
}

/** Keeps only overrides that differ from the preset, so "customized" always means something changed. */
export function tidyOverrides(preset: PresetName, overrides: Partial<WorkflowSettings>): Partial<WorkflowSettings> {
  const base = PRESET_SETTINGS[preset];
  const out: Partial<WorkflowSettings> = {};
  for (const k of SETTING_KEYS) if (k in overrides && !sameSetting(overrides[k], base[k])) (out as any)[k] = overrides[k];
  return out;
}

/** Reads the `workflow:` entry of a project in masna.yml. Undefined means Standard. */
export function parseWorkflow(raw: unknown): WorkflowConfig | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'string') raw = { preset: raw };
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new WorkflowError('workflow must be a preset name or a mapping with a preset');
  const r = raw as Record<string, unknown>;
  const preset = r.preset ?? 'standard';
  if (!isPreset(preset)) throw new WorkflowError(`workflow preset must be one of ${PRESETS.join(', ')}`);
  const byYaml = new Map(SETTING_KEYS.map((k) => [YAML_KEYS[k], k]));
  const overrides: Partial<WorkflowSettings> = {};
  for (const [y, v] of Object.entries(r)) {
    if (y === 'preset') continue;
    const k = byYaml.get(y);
    if (!k) throw new WorkflowError(`unknown workflow setting "${y}" (known: preset, ${[...byYaml.keys()].join(', ')})`);
    (overrides as any)[k] = checkSetting(k, v === '' ? null : v);
  }
  return { preset, overrides: tidyOverrides(preset, overrides) };
}

/** The `workflow:` entry to write to masna.yml, or undefined for plain Standard. */
export function serializeWorkflow(w: WorkflowConfig | undefined): Record<string, unknown> | undefined {
  if (!w) return undefined;
  const overrides = tidyOverrides(w.preset, w.overrides);
  if (w.preset === 'standard' && !Object.keys(overrides).length) return undefined;
  const out: Record<string, unknown> = { preset: w.preset };
  for (const k of SETTING_KEYS) {
    if (!(k in overrides)) continue;
    const v = overrides[k];
    out[YAML_KEYS[k]] = typeof v === 'boolean' ? (v ? 'on' : 'off') : k === 'blockAt' ? `P${v}` : k === 'models' || k === 'efforts' ? { ...(v as StepModels) } : k === 'specialists' ? structuredClone(v) : v;
  }
  return out;
}

/** Throws WorkflowError when the workflow's settings conflict. */
export function validateWorkflow(w: WorkflowConfig | undefined): void {
  if (!w) return;
  if (!isPreset(w.preset)) throw new WorkflowError(`workflow preset must be one of ${PRESETS.join(', ')}`);
  for (const k of Object.keys(w.overrides) as (keyof WorkflowSettings)[]) {
    if (!SETTING_KEYS.includes(k)) throw new WorkflowError(`unknown workflow setting ${String(k)}`);
    checkSetting(k, w.overrides[k]);
  }
  const problems = workflowProblems(resolveWorkflow(w).settings);
  if (problems.length) throw new WorkflowError(`workflow: ${problems.join('; ')}`);
}

// ---- The stage catalogue ----

export type StageId =
  | 'plan' | 'approve' | 'tests' | 'build' | 'review' | 'challenge' | 'fix' | 'screenshots' | 'local-ci' | 'pr' | 'pr-fixes' | 'ci-fixes'
  | 'own-pr-review' | 'own-pr-ci' | 'gate' | 'merge' | 'watch';

export interface StageInfo {
  id: StageId;
  name: string;
  /** Which path it sits on: the task path, or the path every PR takes. */
  path: 'task' | 'pr';
  /** Set when no workflow can switch it off, with why. */
  locked?: string;
}

/** Every stage a workflow can contain, in order. */
export const STAGES: readonly StageInfo[] = [
  { id: 'plan', name: 'Plan', path: 'task' },
  { id: 'approve', name: 'Approve the plan', path: 'task' },
  { id: 'tests', name: 'Write tests', path: 'task' },
  { id: 'build', name: 'Build', path: 'task' },
  { id: 'screenshots', name: 'Visual check', path: 'task' },
  { id: 'review', name: 'Review', path: 'task' },
  { id: 'challenge', name: 'Challenge the review', path: 'task' },
  { id: 'fix', name: 'Fix', path: 'task' },
  { id: 'local-ci', name: 'Local CI', path: 'task' },
  { id: 'pr', name: 'Pull request', path: 'task' },
  { id: 'pr-fixes', name: 'Fix PR comments', path: 'task' },
  { id: 'ci-fixes', name: 'Fix failing CI', path: 'task' },
  { id: 'own-pr-review', name: 'Review your PRs', path: 'pr' },
  { id: 'own-pr-ci', name: 'Fix CI on your PRs', path: 'pr' },
  { id: 'gate', name: 'Gate', path: 'pr', locked: 'Every PR is judged by the gate; no workflow skips it.' },
  { id: 'merge', name: 'Merge', path: 'pr', locked: 'Only what passes the gate merges, and risky or owned paths still need a person.' },
  { id: 'watch', name: 'Watch after merge', path: 'pr', locked: 'Merges are watched so a break can be reverted.' },
];

export interface StageState extends StageInfo {
  on: boolean;
  /** Why the stage is off, or a note on how it runs. */
  note?: string;
}

/** The catalogue with each stage on or off under these settings. */
export function stagesOf(s: WorkflowSettings): StageState[] {
  const task = s.buildTasks;
  const planned = task && s.planMode !== 'off';
  const approveNote = !task ? undefined : s.planMode === 'off' ? 'No plan to approve. The merge check still asks the approvers your policy names.'
    : s.planMode === 'task' ? 'Waits only when an approver rule covers its files, or the task and the code disagree.'
      : s.planApproval === 'skip-low-risk' ? 'Low-risk plans start without waiting; owned paths still wait for their approvers.' : undefined;
  const on: Record<StageId, [boolean, string?]> = {
    plan: [planned, !task ? undefined : s.planMode === 'task' ? 'Your task is the plan: a quick read lists its files, steps and tests.' : s.planMode === 'off' ? 'Off: the task goes straight to the build.' : undefined],
    approve: [planned, approveNote],
    tests: [task && locksTests(s.testFirst), !task ? undefined : s.testFirst === 'hidden' ? 'Some tests stay hidden from the builder.' : s.testFirst === 'same-agent' ? 'The builder is asked to write its tests first; nothing is locked.' : undefined],
    build: [task],
    review: [task && s.review !== 'off'],
    challenge: [task && s.review === 'debate'],
    fix: [task && s.review !== 'off' && s.fixRounds > 0, task && s.fixRounds > 0 ? `Up to ${s.fixRounds} round${s.fixRounds === 1 ? '' : 's'}.` : undefined],
    screenshots: [task && s.screenshots, task && s.screenshots ? 'Runs when the repo policy sets up proof.screenshots.' : undefined],
    'local-ci': [task && s.localCi, task && s.localCi ? 'Runs the CI jobs the project lists with act, before the PR. Needs act installed.' : undefined],
    pr: [task],
    'pr-fixes': [task && s.fixPrComments],
    'ci-fixes': [task && s.ciFixRounds > 0, task && s.ciFixRounds > 0 ? `Up to ${s.ciFixRounds} round${s.ciFixRounds === 1 ? '' : 's'}, then the PR is yours.` : undefined],
    'own-pr-review': [s.reviewOwnPrs],
    'own-pr-ci': [s.fixOwnPrCi && s.ciFixRounds > 0, s.fixOwnPrCi ? `Pushes the fix onto your branch, up to ${s.ciFixRounds} round${s.ciFixRounds === 1 ? '' : 's'}. Never anyone else's PR.` : undefined],
    gate: [true],
    merge: [true],
    watch: [true],
  };
  return STAGES.map((st) => {
    const [isOn, note] = on[st.id];
    const off = !isOn && !st.locked ? (st.path === 'task' && !task ? 'This workflow does not build tasks.' : 'Off in this workflow.') : undefined;
    return { ...st, on: isOn, ...(note ?? off ? { note: (note ?? off)! } : {}) };
  });
}

/** Why a workflow cannot change now, or null. `running` are the project's tasks still on their way to a PR. */
/** A task without a pull request yet started from the old branch and would open onto the new one. */
export function baseBranchLockReason(running: { num: number; prNumber: number | null }[]): string | null {
  const early = running.filter((t) => !t.prNumber).map((t) => `#${t.num}`);
  return early.length ? `${early.join(', ')} ${early.length === 1 ? 'has' : 'have'} no pull request yet. Finish or cancel ${early.length === 1 ? 'it' : 'them'} first.` : null;
}

export function workflowLockReason(running: { num: number; title: string; state: string }[]): string | null {
  if (!running.length) return null;
  const list = running.slice(0, 5).map((t) => `#${t.num} ${t.title} (${t.state.replace('_', ' ')})`).join(', ');
  const more = running.length > 5 ? ` and ${running.length - 5} more` : '';
  const n = running.length === 1 ? '1 task is' : `${running.length} tasks are`;
  return `${n} still running under the current workflow: ${list}${more}. Let them reach a pull request, or cancel them, then change the workflow. Tasks with an open PR or stuck keep the workflow they started with.`;
}

/** Sets each finding's blocking flag from its priority and the workflow's line. Findings without a priority keep theirs. */
export function classifyFindings<F extends { severity: 'blocking' | 'minor'; priority?: Severity; unverified?: boolean }>(findings: F[], blockAt: Severity): F[] {
  return findings.map((f) => (f.priority || f.unverified ? { ...f, severity: !f.unverified && f.priority! >= blockAt ? 'blocking' : 'minor' } : f));
}

/** Old-style findings: blocking reads as P4, minor as P2. */
export const priorityOfOld = (severity: string): Severity => (severity === 'blocking' ? 4 : 2);

/** Files and folders that steer coding agents. The reviewer runs without them, so a change cannot steer its own review. */
export const AGENT_CONFIG_PATHS = ['.claude', '.codex', '.cursor', '.mcp.json', '.gemini', '.opencode', 'opencode.json', 'opencode.jsonc'];
