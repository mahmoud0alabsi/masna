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

const KEYS: SettingKey[] = ['buildTasks', 'planApproval', 'review', 'challenger', 'fixRounds', 'blockAt', 'screenshots', 'localCi', 'fixPrComments', 'ciFixRounds', 'fixOwnPrCi', 'reviewOwnPrs', 'maxReviewLines', 'models'];

export type Agent = 'claude-code' | 'codex' | 'opencode';
export type Models = Settings['models'];
export type ModelStep = Exclude<keyof Models, 'default'>;

/** Agent steps in the order a task meets them, with what each does. */
export const MODEL_STEPS: { id: ModelStep; name: string; hint: string }[] = [
  { id: 'plan', name: 'Plan', hint: 'writes the plan' },
  { id: 'build', name: 'Build', hint: 'writes the code' },
  { id: 'review', name: 'Review', hint: 'reviews the change' },
  { id: 'challenge', name: 'Challenge the review', hint: 'argues with the reviewer' },
  { id: 'fix', name: 'Fix review findings', hint: 'fixes what the review blocked' },
  { id: 'pr_comments', name: 'Fix PR comments', hint: 'your review comments on the PR' },
  { id: 'ci_fix', name: 'Fix failing CI', hint: 'reads the failed log' },
  { id: 'conflict', name: 'Resolve conflicts', hint: 'merges main into the PR' },
];

const CLAUDE_ALIAS = /^(default|best|opus|sonnet|haiku|fable|opusplan)(\[[a-z0-9]+\])?$/i;
/** Which agent runs a model name: provider/model is OpenCode's, claude-* and Claude Code's aliases Claude's, the rest Codex's. */
export const modelAgent = (m: string): Agent => (m.includes('/') ? 'opencode' : /^claude-/i.test(m) || CLAUDE_ALIAS.test(m) ? 'claude-code' : 'codex');

/** The agent on each step under these settings (the challenger as set, or the other one from the reviewer). */
export function stepAgent(v: Pick<WorkflowView, 'agents'>, s: Settings, step: ModelStep): Agent {
  if (step === 'review') return v.agents.reviewer;
  if (step === 'challenge') return s.challenger ?? (v.agents.reviewer === 'claude-code' ? 'codex' : 'claude-code');
  return v.agents.runner;
}

/** The model a step runs on: its own pick, else the default, if its agent can run it; null is the agent's default. */
export function stepModel(s: Settings, step: ModelStep, agent: Agent): string | null {
  for (const m of [s.models?.[step], s.models?.default]) if (m && modelAgent(m) === agent) return m;
  return null;
}

/** Sets one step's model (or the default); null or empty goes back to inheriting. */
export function setModel(d: Draft, step: ModelStep | 'default', model: string | null): Draft {
  const models: Models = { ...(d.settings.models ?? {}) };
  const m = model?.trim();
  if (m) models[step] = m;
  else delete models[step];
  return { ...d, settings: { ...d.settings, models } };
}

/** Steps that are on under these settings: their models matter. */
export function activeSteps(s: Settings): ModelStep[] {
  const task = s.buildTasks;
  const review = s.review !== 'off';
  return MODEL_STEPS.map((x) => x.id).filter((id) => {
    if (id === 'plan' || id === 'build' || id === 'conflict') return task;
    if (id === 'review') return review && (task || s.reviewOwnPrs);
    if (id === 'challenge') return s.review === 'debate' && (task || s.reviewOwnPrs);
    if (id === 'fix') return task && review && s.fixRounds > 0;
    if (id === 'pr_comments') return task && s.fixPrComments;
    return s.ciFixRounds > 0 && (task || s.fixOwnPrCi);
  });
}

/** The models offered as the default: those of every agent on a step that is on. */
export function defaultChoices(v: Pick<WorkflowView, 'agents' | 'modelChoices'>, s: Settings): { id: string; name: string }[] {
  const agents = new Set(activeSteps(s).map((step) => stepAgent(v, s, step)));
  return [...agents].flatMap((a) => v.modelChoices[a]);
}

/** Equal settings values, the models mapping included. */
export function same(a: unknown, b: unknown): boolean {
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined).sort();
    const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined).sort();
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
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

/** Picking a preset starts from its settings: changes made on top of the old preset are dropped. */
export const pickPreset = (v: WorkflowView, preset: PresetId): Draft => ({ preset, settings: presetSettings(v, preset) });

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

/** Problems the engine would refuse, so the Save button can say why before trying. Pass the view to check models too. */
export function problems(s: Settings, v?: Pick<WorkflowView, 'agents'>): string[] {
  const out: string[] = [];
  if (v) {
    for (const st of MODEL_STEPS) {
      const m = s.models?.[st.id];
      const agent = stepAgent(v, s, st.id);
      if (m && modelAgent(m) !== agent) out.push(`${st.name} runs on ${AGENT_NAME[agent]}, which cannot run ${m}.`);
    }
  }
  if (!s.buildTasks && !s.reviewOwnPrs && !s.fixOwnPrCi) out.push('This workflow does nothing: turn on building tasks or reviewing your own PRs.');
  if (s.reviewOwnPrs && s.review === 'off') out.push('Reviewing your own PRs needs review on.');
  if (!s.buildTasks && s.fixPrComments) out.push('Fixing PR comments needs building tasks on.');
  if (s.review === 'off' && s.fixPrComments) out.push('Fixing PR comments needs review on.');
  if (!s.buildTasks && !s.fixOwnPrCi && s.ciFixRounds > 0) out.push('Fixing failing CI needs building tasks on, or fixing CI on your PRs: set it to 0.');
  if (s.fixOwnPrCi && s.ciFixRounds === 0) out.push('Fixing CI on your PRs needs at least 1 CI fix round.');
  if (!s.buildTasks && s.localCi) out.push('Local CI runs on what the factory builds, so it needs building tasks on.');
  if (s.review === 'off' && s.fixRounds > 0) out.push('Fix rounds need review on: set them to 0 or turn review on.');
  return out;
}

const rounds = (n: number) => `${n} fix round${n === 1 ? '' : 's'}`;

/** What a task goes through under these settings, step by step; empty when no tasks are built. */
export function summarySteps(s: Settings): string[] {
  if (!s.buildTasks) return [];
  const steps = ['plan', s.planApproval === 'always' ? 'you approve' : 'you approve (low-risk plans start on their own)', 'build'];
  if (s.screenshots) steps.push('visual check');
  if (s.review !== 'off') {
    steps.push(`${s.review === 'debate' ? 'two reviewers' : 'one reviewer'}, P${s.blockAt}${s.blockAt < 5 ? ' and up' : ''} block`);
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
