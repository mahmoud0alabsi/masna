// The workflow editor on the Workflow page: a draft of the project's workflow, what changed from the
// saved one, the patch the engine takes, and a sentence saying what a task will go through.
// Pure, so it is unit-tested; the component only draws it.

import type { WorkflowView } from '@api/types.ts';

export type Settings = WorkflowView['settings'];
export type SettingKey = keyof Settings;
export type PresetId = WorkflowView['preset'];

export interface Draft {
  preset: PresetId;
  settings: Settings;
}

const KEYS: SettingKey[] = ['buildTasks', 'planMode', 'planApproval', 'review', 'challenger', 'fixRounds', 'blockAt', 'screenshots', 'testFirst', 'testApproval', 'guardTests', 'localCi', 'fixPrComments', 'ciFixRounds', 'fixOwnPrCi', 'reviewOwnPrs', 'maxReviewLines', 'reviewTests', 'maxTaskCost', 'models', 'specialistsEveryRound', 'specialists', 'webAccess', 'webSites', 'memoryPr'];

export type Agent = 'claude-code' | 'codex' | 'opencode';
export type Models = Settings['models'];
export type ModelStep = Exclude<keyof Models, 'default'>;

/** Agent steps in the order a task meets them, with what each does. */
export const MODEL_STEPS: { id: ModelStep; name: string; hint: string }[] = [
  { id: 'plan', name: 'Plan', hint: 'writes the plan' },
  { id: 'tests', name: 'Write tests', hint: 'writes the tests before the build' },
  { id: 'build', name: 'Build', hint: 'writes the code' },
  { id: 'review', name: 'Review', hint: 'reviews the change' },
  { id: 'specialists', name: 'Specialist reviewers', hint: 'the extra reviewers, one kind of problem each' },
  { id: 'challenge', name: 'Challenge the review', hint: 'argues with the reviewer' },
  { id: 'fix', name: 'Fix review findings', hint: 'fixes what the review blocked' },
  { id: 'pr_comments', name: 'Fix PR comments', hint: 'your review comments on the PR' },
  { id: 'ci_fix', name: 'Fix failing CI', hint: 'reads the failed log' },
  { id: 'conflict', name: 'Resolve conflicts', hint: 'merges main into the PR' },
];

const CLAUDE_ALIAS = /^(default|best|opus|sonnet|haiku|fable|opusplan)(\[[a-z0-9]+\])?$/i;
/** Which agent runs a model name: provider/model is OpenCode's, claude-* and Claude Code's aliases Claude's, the rest Codex's. */
export const modelAgent = (m: string): Agent => (m.includes('/') || m === 'opencode' ? 'opencode' : m === 'claude-code' || /^claude-/i.test(m) || CLAUDE_ALIAS.test(m) ? 'claude-code' : 'codex');

/** A stored value that names a provider and no model: the step runs that agent on its own default. */
export const isProvider = (m: string): m is Agent => m === 'claude-code' || m === 'codex' || m === 'opencode';

type ViewAgents = Pick<WorkflowView, 'agents'>;

/** The agent on each step under these settings. The engine's rules (stepSetup in src/config.ts), in the browser. */
export function stepAgent(v: ViewAgents, s: Settings, step: ModelStep): Agent {
  const own = s.models?.[step];
  const def = s.models?.default;
  const { runner, reviewer } = v.agents;
  if (own) return modelAgent(own);
  if (step === 'specialists') return stepAgent(v, s, 'review');
  if (step === 'challenge') return s.challenger ?? (stepAgent(v, s, 'review') === 'claude-code' ? 'codex' : 'claude-code');
  if (step === 'review' && reviewer !== runner) return reviewer;
  if (def) return modelAgent(def);
  return step === 'review' ? reviewer : runner;
}

/** The model a step runs on: its own pick, else the default, if its agent can run it; null is the agent's default. */
export function stepModel(s: Settings, step: ModelStep, agent: Agent): string | null {
  const own = s.models?.[step];
  if (own) return isProvider(own) ? null : own;
  if (step === 'specialists') return stepModel(s, 'review', agent);
  const def = s.models?.default;
  return def && !isProvider(def) && modelAgent(def) === agent ? def : null;
}

/** Sets one step's model (or the default); null or empty goes back to inheriting. */
export function setModel(d: Draft, step: ModelStep | 'default', model: string | null): Draft {
  const models: Models = { ...(d.settings.models ?? {}) };
  const m = model?.trim();
  if (m) models[step] = m;
  else delete models[step];
  return { ...d, settings: { ...d.settings, models } };
}

/** Sets one step's effort (or the default); null or empty goes back to inheriting. */
export function setEffort(d: Draft, step: ModelStep | 'default', effort: string | null): Draft {
  const efforts = { ...(d.settings.efforts ?? {}) };
  if (effort) efforts[step] = effort;
  else delete efforts[step];
  return { ...d, settings: { ...d.settings, efforts } };
}

/** The levels a row can pick: the chosen model's own when it says, else the ones all of the agent's take. */
export function effortLevels(v: Pick<WorkflowView, 'modelChoices' | 'effortChoices'> & Partial<Pick<WorkflowView, 'defaults'>>, agent: Agent, model: string | null): string[] {
  // With no model picked, the levels are those of the model the agent would run.
  const id = model ?? (agent === 'opencode' ? undefined : v.defaults?.[agent]?.model);
  return v.modelChoices[agent].find((m) => m.id === id)?.efforts ?? v.effortChoices[agent];
}

/** What this agent runs with no model picked, once its tool has said. */
export const usualFor = (v: Pick<WorkflowView, 'defaults'>, agent: Agent) => (agent === 'opencode' ? undefined : v.defaults?.[agent]);

/** The effort a row runs at with none picked: the model's own default; with no model, the agent's. */
export function usualEffort(v: Pick<WorkflowView, 'modelChoices' | 'defaults'>, agent: Agent, model: string | null): string | null {
  if (model) return v.modelChoices[agent].find((m) => m.id === model)?.defaultEffort ?? null;
  return usualFor(v, agent)?.effort ?? null;
}

/** A separate agent writes the tests before the build, and they are locked. */
export const writesFirst = (s: Pick<Settings, 'testFirst'>): boolean => s.testFirst === 'separate' || s.testFirst === 'hidden';

/** Steps that are on under these settings: their models matter. */
export function activeSteps(s: Settings): ModelStep[] {
  const task = s.buildTasks;
  const review = s.review !== 'off';
  return MODEL_STEPS.map((x) => x.id).filter((id) => {
    if (id === 'plan') return task && s.planMode !== 'off';
    if (id === 'build' || id === 'conflict') return task;
    if (id === 'tests') return task && writesFirst(s);
    if (id === 'review' || id === 'specialists') return review && (task || s.reviewOwnPrs);
    if (id === 'challenge') return s.review === 'debate' && (task || s.reviewOwnPrs);
    if (id === 'fix') return task && review && s.fixRounds > 0;
    if (id === 'pr_comments') return task && s.fixPrComments;
    return s.ciFixRounds > 0 && (task || s.fixOwnPrCi);
  });
}

const AGENTS: Agent[] = ['claude-code', 'codex', 'opencode'];

/** The providers a row offers: those with a saved sign-in, OpenCode (its free models need none), and any already picked. */
export function listedProviders(v: Pick<WorkflowView, 'agents' | 'providers'>, s: Settings): Agent[] {
  const picked = new Set<Agent>([...Object.values(s.models ?? {}).map((m) => modelAgent(m!)), ...activeSteps(s).map((step) => stepAgent(v, s, step))]);
  return AGENTS.filter((a) => a === 'opencode' || v.providers[a].ready || picked.has(a));
}

/** The agents without a saved sign-in, with the variable each needs and what saving it gives. */
export function missingKeys(v: Pick<WorkflowView, 'providers'>): { agent: Agent; env: string; why: string }[] {
  return AGENTS.filter((a) => !v.providers[a].ready).map((agent) => ({
    agent,
    env: v.providers[agent].env,
    why: agent === 'opencode' ? 'OpenCode runs its free models without a key. Its other models need one.' : `${AGENT_NAME[agent]} needs a key before you can use it here.`,
  }));
}

export interface ModelGroup {
  /** Null: no heading. */
  label: string | null;
  /** True when these need a sign-in that is not saved. */
  locked: boolean;
  models: { id: string; name: string }[];
}

const FREE_OPENCODE = /^opencode\/(.+-free|big-pickle)$/;

/** A provider's models. OpenCode's are grouped by what they cost. */
export function modelGroups(v: Pick<WorkflowView, 'modelChoices' | 'providers'>, agent: Agent): ModelGroup[] {
  const all = v.modelChoices[agent];
  if (agent !== 'opencode') return [{ label: null, locked: false, models: all }];
  const { ready, env } = v.providers.opencode;
  const paid = (label: string, models: ModelGroup['models']): ModelGroup => ({ label: ready ? label : `${label}, needs ${env}`, locked: !ready, models });
  return [
    { label: 'Free, no key needed', locked: false, models: all.filter((m) => FREE_OPENCODE.test(m.id)) },
    paid('Go subscription', all.filter((m) => m.id.startsWith('opencode-go/'))),
    paid('Zen, pay per token', all.filter((m) => m.id.startsWith('opencode/') && !FREE_OPENCODE.test(m.id))),
  ].filter((g) => g.models.length > 0);
}

/** What to store when a row's provider changes; null leaves the row on what it inherits. */
export function pickProvider(v: ViewAgents, row: ModelStep | 'default', provider: Agent | null): string | null {
  return row === 'default' && provider === v.agents.runner ? null : provider;
}

/** Why a typed model name cannot go on a row with this provider, or null. */
export function typedModelProblem(provider: Agent, model: string): string | null {
  if (modelAgent(model) === provider) return null;
  if (provider === 'opencode') return 'OpenCode models look like provider/model.';
  return `That is ${modelAgent(model) === 'opencode' ? 'an' : 'a'} ${AGENT_NAME[modelAgent(model)]} model. Change the provider to use it.`;
}

/** Equal settings values, the models and specialists mappings included. */
export function same(a: unknown, b: unknown): boolean {
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined).sort();
    const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined).sort();
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

/** Settings stored now that the pipeline does not run yet. Shown, but marked. */
export const LATER: Partial<Record<SettingKey, string>> = {
};

export const draftOf = (v: WorkflowView): Draft => ({ preset: v.preset, settings: { ...v.settings } });

export function presetSettings(v: WorkflowView, preset: PresetId): Settings {
  return { ...v.presets.find((p) => p.id === preset)!.settings };
}

/**
 * Picking a preset starts from its settings: changes made on top of the old preset are dropped.
 * Specialists are kept from `keep`, since no preset has any and your own take typing.
 */
export const pickPreset = (v: WorkflowView, preset: PresetId, keep?: Settings): Draft => {
  const settings = presetSettings(v, preset);
  return { preset, settings: keep ? { ...settings, specialists: keep.specialists } : settings };
};

export const setSetting = <K extends SettingKey>(d: Draft, key: K, value: Settings[K]): Draft => ({ ...d, settings: { ...d.settings, [key]: value } });

/** Settings that differ from the draft's preset. */
export function customized(v: WorkflowView, d: Draft): SettingKey[] {
  const base = presetSettings(v, d.preset);
  return KEYS.filter((k) => !same(d.settings[k], base[k]));
}

/** Whether the draft differs from what is saved. */
export function dirty(v: WorkflowView, d: Draft): boolean {
  return d.preset !== v.preset || KEYS.some((k) => !same(d.settings[k], v.settings[k]));
}

/** The body for POST /config: the preset, reset, then only the settings that differ from it. */
export function workflowPatch(v: WorkflowView, d: Draft): { workflow: { preset: PresetId; reset: true; settings?: Partial<Settings> } } {
  const base = presetSettings(v, d.preset);
  const settings: Partial<Settings> = {};
  for (const k of KEYS) if (!same(d.settings[k], base[k])) (settings as Record<string, unknown>)[k] = d.settings[k];
  return { workflow: { preset: d.preset, reset: true, ...(Object.keys(settings).length ? { settings } : {}) } };
}

export const AGENT_NAME: Record<Agent, string> = { 'claude-code': 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };

/** Why Save would fail or the first task would, so the button can say it before trying. Pass the view to check models too. */
export function problems(s: Settings, v?: ViewAgents): string[] {
  const out: string[] = [];
  if (v) {
    const missing = activeSteps(s).filter((step) => (step !== 'specialists' || s.models?.specialists) && stepAgent(v, s, step) === 'opencode' && !stepModel(s, step, 'opencode'));
    if (missing.length) out.push(`Choose an OpenCode model for ${MODEL_STEPS.filter((x) => missing.includes(x.id)).map((x) => x.name).join(', ')}.`);
  }
  if (!s.buildTasks && !s.reviewOwnPrs && !s.fixOwnPrCi) out.push('This workflow does nothing: turn on building tasks or reviewing your own PRs.');
  if (s.reviewOwnPrs && s.review === 'off') out.push('Reviewing your own PRs needs review on.');
  if (!s.buildTasks && s.fixPrComments) out.push('Fixing PR comments needs building tasks on.');
  if (s.review === 'off' && s.fixPrComments) out.push('Fixing PR comments needs review on.');
  if (!s.buildTasks && !s.fixOwnPrCi && s.ciFixRounds > 0) out.push('Fixing failing CI needs building tasks on, or fixing CI on your PRs: set it to 0.');
  if (s.fixOwnPrCi && s.ciFixRounds === 0) out.push('Fixing CI on your PRs needs at least 1 CI fix round.');
  if (!s.buildTasks && s.localCi) out.push('Local CI runs on what Masna builds, so it needs building tasks on.');
  if (s.testApproval && !writesFirst(s)) out.push('Approving tests needs a separate test writer: change Test first or turn approval off.');
  if (s.review === 'off' && s.fixRounds > 0) out.push('Fix rounds need review on: set them to 0 or turn review on.');
  return out;
}

const rounds = (n: number) => `${n} fix round${n === 1 ? '' : 's'}`;

/** What a task goes through under these settings, step by step; empty when no tasks are built. */
export function summarySteps(s: Settings): string[] {
  if (!s.buildTasks) return [];
  const steps = s.planMode === 'off' ? []
    : s.planMode === 'task' ? ['your task is the plan (waits for you only if needed)']
      : ['plan', s.planApproval === 'always' ? 'you approve' : 'you approve (low-risk plans start on their own)'];
  if (writesFirst(s)) steps.push(s.testFirst === 'hidden' ? 'tests written first, some hidden' : 'tests written first');
  if (s.testApproval && writesFirst(s)) steps.push('you approve the tests');
  steps.push(s.testFirst === 'same-agent' ? 'build, tests first' : 'build');
  if (s.screenshots) steps.push('visual check');
  if (s.review !== 'off') {
    const added = LEVELS.some((level) => s.specialists?.[level]?.length);
    steps.push(`${s.review === 'debate' ? 'two reviewers' : 'one reviewer'}${added ? ' and your specialists' : ''}, P${s.blockAt}${s.blockAt < 5 ? ' and up' : ''} block`);
    steps.push(s.fixRounds ? `up to ${rounds(s.fixRounds)}` : 'blocking findings wait for you');
  }
  if (s.localCi) steps.push('your CI runs locally');
  steps.push('pull request');
  if (s.fixPrComments) steps.push('fixes review comments');
  if (s.ciFixRounds) steps.push(`up to ${s.ciFixRounds} CI fix round${s.ciFixRounds === 1 ? '' : 's'}`);
  steps.push('the gate');
  return steps;
}

/** One line: what a task goes through under these settings. */
export function summaryLine(s: Settings): string {
  if (!s.buildTasks) return s.reviewOwnPrs ? 'No tasks are built. Pull requests you open get reviewed, then the gate judges them.' : 'Nothing runs.';
  return summarySteps(s).join(' → ');
}

export type Level = 'high' | 'medium' | 'low';
export const LEVELS: Level[] = ['high', 'medium', 'low'];
type Specialists = Settings['specialists'];
type SpecialistView = Pick<WorkflowView, 'builtinSpecialists' | 'policySpecialists'>;

export interface SpecialistRow {
  id: string;
  name: string;
  /** What it looks for. */
  about: string;
  /** Yours, so it can be removed. */
  own: boolean;
  /** policy: the policy file requires it. on or off: your choice. none: only the policy file can run it. */
  cells: Record<Level, 'policy' | 'on' | 'off' | 'none'>;
}

/** Built-in specialists, your own, then the policy file's own. */
export function specialistRows(v: SpecialistView, s: Settings): SpecialistRow[] {
  const policy = v.policySpecialists;
  const theirs = policy?.custom ?? {};
  const mine = s.specialists?.custom ?? {};
  const row = (id: string, name: string, about: string, own: boolean, pickable: boolean): SpecialistRow => ({
    id, name, about, own,
    cells: Object.fromEntries(LEVELS.map((level) => [level, policy?.byTier[level]?.includes(id) ? 'policy' : !pickable ? 'none' : s.specialists?.[level]?.includes(id) ? 'on' : 'off'])) as SpecialistRow['cells'],
  });
  return [
    ...v.builtinSpecialists.map((b) => row(b.id, b.name, b.focus, false, true)),
    // The policy's words win when a name is in both, as they do when the task runs.
    ...Object.entries(mine).map(([id, focus]) => row(id, id, theirs[id] ?? focus, true, true)),
    ...Object.entries(theirs).filter(([id]) => !(id in mine)).map(([id, focus]) => row(id, id, focus, false, false)),
  ];
}

/** The specialists the policy file adds for some paths, whatever the risk level. */
export function pathSpecialists(v: SpecialistView): { glob: string; names: string[] }[] {
  return (v.policySpecialists?.byPath ?? []).map((r) => ({ glob: r.glob, names: r.lenses.map((id) => v.builtinSpecialists.find((b) => b.id === id)?.name ?? id) }));
}

/** The engine's stored order (checkSpecialists), so an undone change compares equal. */
function ordered(v: SpecialistView, x: Specialists): Specialists {
  const custom = Object.fromEntries(Object.entries(x.custom ?? {}).sort(([a], [b]) => a.localeCompare(b)));
  const order = [...v.builtinSpecialists.map((b) => b.id), ...Object.keys(custom)];
  const out: Specialists = {};
  for (const level of LEVELS) {
    const list = order.filter((id) => x[level]?.includes(id));
    if (list.length) out[level] = list;
  }
  if (Object.keys(custom).length) out.custom = custom;
  return out;
}

export function toggleSpecialist(v: SpecialistView, d: Draft, level: Level, id: string): Draft {
  if (v.policySpecialists?.byTier[level]?.includes(id)) return d;
  const now = d.settings.specialists ?? {};
  const list = now[level] ?? [];
  const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  return setSetting(d, 'specialists', ordered(v, { ...now, [level]: next }));
}

export const addSpecialist = (d: Draft, name: string, focus: string): Draft =>
  setSetting(d, 'specialists', { ...d.settings.specialists, custom: { ...d.settings.specialists?.custom, [name.trim()]: focus.trim() } });

export function removeSpecialist(d: Draft, name: string): Draft {
  const { custom: own, ...levels } = d.settings.specialists ?? {};
  const { [name]: _, ...custom } = own ?? {};
  const out: Specialists = Object.keys(custom).length ? { custom } : {};
  for (const level of LEVELS) {
    const list = levels[level]?.filter((x) => x !== name);
    if (list?.length) out[level] = list;
  }
  return setSetting(d, 'specialists', out);
}

/** Why a specialist of your own cannot take this name, or null. The engine checks the same. */
export function specialistNameProblem(v: SpecialistView, s: Settings, name: string): string | null {
  const n = name.trim();
  if (!/^[A-Za-z][A-Za-z0-9 _-]{0,39}$/.test(n)) return 'Use letters, numbers, spaces, - or _, up to 40, starting with a letter.';
  const taken = [...v.builtinSpecialists.flatMap((b) => [b.id, b.name]), ...Object.keys(v.policySpecialists?.custom ?? {}), ...Object.keys(s.specialists?.custom ?? {}), 'general', 'constructor', 'prototype'];
  if (taken.some((x) => x.toLowerCase() === n.toLowerCase())) return 'That name is taken.';
  if (Object.keys(s.specialists?.custom ?? {}).length >= 10) return 'You have 10 of your own, the most allowed.';
  return null;
}
