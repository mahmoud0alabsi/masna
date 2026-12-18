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

const KEYS: SettingKey[] = ['buildTasks', 'planApproval', 'review', 'challenger', 'fixRounds', 'blockAt', 'screenshots', 'localCi', 'fixPrComments', 'ciFixRounds', 'fixOwnPrCi', 'reviewOwnPrs', 'maxReviewLines'];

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
  return KEYS.filter((k) => d.settings[k] !== base[k]);
}

/** Whether the draft differs from what is saved. */
export function dirty(v: WorkflowView, d: Draft): boolean {
  return d.preset !== v.preset || KEYS.some((k) => d.settings[k] !== v.settings[k]);
}

/** The body for POST /config: the preset, reset, then only the settings that differ from it. */
export function workflowPatch(v: WorkflowView, d: Draft): { workflow: { preset: PresetId; reset: true; settings?: Partial<Settings> } } {
  const base = presetSettings(v, d.preset);
  const settings: Partial<Settings> = {};
  for (const k of KEYS) if (d.settings[k] !== base[k]) (settings as Record<string, unknown>)[k] = d.settings[k];
  return { workflow: { preset: d.preset, reset: true, ...(Object.keys(settings).length ? { settings } : {}) } };
}

/** Problems the engine would refuse, so the Save button can say why before trying. */
export function problems(s: Settings): string[] {
  const out: string[] = [];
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
  if (s.review !== 'off') {
    steps.push(`${s.review === 'debate' ? 'two reviewers' : 'one reviewer'}, P${s.blockAt}${s.blockAt < 5 ? ' and up' : ''} block`);
    steps.push(s.fixRounds ? `up to ${rounds(s.fixRounds)}` : 'blocking findings wait for you');
  }
  if (s.screenshots) steps.push('screenshots');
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
