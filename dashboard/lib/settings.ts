// What the two Settings pages share that is not drawing: their sections, the words for an
// engine answer, and the few lines that say how a project is set up. Pure, so all of it is tested.

import type { SettingsView } from '@api/types.ts';
import { modelLabel } from './format.ts';

export interface SectionName {
  id: string;
  label: string;
  danger?: boolean;
}

/** The sections of the settings that hold for every project, in page order. `app` only shows in the desktop app. */
export const GLOBAL_SECTIONS: SectionName[] = [
  { id: 'computer', label: 'This computer' },
  { id: 'agents', label: 'Sign-in and keys' },
  { id: 'github', label: 'GitHub' },
  { id: 'queue', label: 'Queue and limits' },
  { id: 'projects', label: 'Projects' },
  { id: 'app', label: 'Desktop app' },
  { id: 'stop', label: 'Stop auto-merging', danger: true },
];

/** The sections of one project's settings, in page order. */
export const PROJECT_SECTIONS: SectionName[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'general', label: 'Pull requests' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'build', label: 'Agents' },
  { id: 'gate', label: 'Auto-merge' },
  { id: 'merge', label: 'Merging' },
  { id: 'github', label: 'GitHub' },
  { id: 'danger', label: 'Danger', danger: true },
];

/** What the engine said to a save or an action. */
export interface Answer {
  ok: boolean;
  text: string;
}

/** The answer in words: the engine's note or its reason, with the title of a refusal in front. */
export function answerOf(r: { ok: boolean; note?: string; error?: string; title?: string }, okText: string): Answer {
  return { ok: r.ok, text: r.ok ? (r.note ?? okText) : `${r.title ? `${r.title}: ` : ''}${r.error ?? 'Masna refused.'}` };
}

/** An engine or GitHub error without the JSON body some of them carry, cut to a line. */
export function shortError(message: string, max = 160): string {
  return message.replace(/:\s*\{[\s\S]*$/, '').slice(0, max);
}

export type SummaryTone = 'ok' | 'bad' | 'you' | 'off';

export interface SummaryLine {
  key: 'may' | 'tasks' | 'merges';
  label: string;
  value: string;
  tone: SummaryTone;
  /** The status in a word, beside the dot. */
  mark: string;
  /** The section of the page that changes it. */
  section: string;
}

const MODE_NAME: Record<string, string> = { observe: 'Observe', advisory: 'Advise', enforce: 'Enforce' };
const MAY: Record<string, string> = {
  observe: 'Watch only: it judges pull requests and posts nothing',
  advisory: 'Comment: it posts its verdict on each pull request',
  enforce: 'Merge: it merges what the rules allow',
};

const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? ''));

/** What merges with no person, in one line. */
export function mergesAlone(data: Pick<SettingsView, 'mode' | 'enforce'> & Partial<Pick<SettingsView, 'pending'>>): { value: string; tone: SummaryTone; mark: string } {
  const e = data.enforce;
  if (data.mode !== 'enforce' || !e) return { value: 'Nothing: every pull request needs a person', tone: 'off', mark: 'Off' };
  if (e.killed?.on) return { value: 'Nothing: auto-merging is stopped', tone: 'bad', mark: 'Stopped' };
  if (e.on.length === 0) return { value: 'Nothing yet: no risk level is switched on', tone: 'off', mark: 'Off' };
  if (e.rulesError || e.problems?.length) return { value: `Nothing until the branch rules are fixed (${list(e.on)} risk is switched on)`, tone: 'bad', mark: 'Held' };
  if (data.pending?.includes('rules')) return { value: 'Checking the branch rules on GitHub…', tone: 'off', mark: 'Checking' };
  const risk = list(e.on);
  return { value: `${risk.charAt(0).toUpperCase()}${risk.slice(1)} risk pull requests, once their checks pass`, tone: 'ok', mark: 'On' };
}

/** Where a project's tasks come from, in one line. */
export function taskSource(c: Pick<SettingsView['config'], 'pipeline' | 'linear' | 'board'>): { value: string; tone: SummaryTone } {
  if (!c.pipeline) return { value: 'Off: Masna only looks at pull requests', tone: 'off' };
  if (c.linear) return { value: `On, from Linear${c.linear.team ? ` team ${c.linear.team}` : ''}${c.linear.label ? ` (label ${c.linear.label})` : ''} and from here`, tone: 'ok' };
  if (c.board) return { value: 'On, from the GitHub board and from here', tone: 'ok' };
  return { value: 'On, for tasks you start here', tone: 'ok' };
}

/** How a project is set up, as the lines its settings page opens with. */
export function projectSummary(data: Pick<SettingsView, 'mode' | 'enforce' | 'config'> & Partial<Pick<SettingsView, 'pending'>>): SummaryLine[] {
  const merges = mergesAlone(data);
  const tasks = taskSource(data.config);
  return [
    { key: 'may', label: 'Masna may', value: MAY[data.mode] ?? data.mode, tone: data.mode === 'observe' ? 'off' : 'ok', mark: MODE_NAME[data.mode] ?? data.mode, section: 'general' },
    { key: 'tasks', label: 'Tasks', value: tasks.value, tone: tasks.tone, mark: data.config.pipeline ? 'On' : 'Off', section: 'tasks' },
    { key: 'merges', label: 'Merges by itself', value: merges.value, tone: merges.tone, mark: merges.mark, section: 'gate' },
  ];
}

const AGENT: Record<string, string> = { 'claude-code': 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };
const STEPS: [key: 'plan' | 'build' | 'review' | 'challenge', label: string, who: 'runner' | 'reviewer'][] = [
  ['plan', 'Plan', 'runner'],
  ['build', 'Build', 'runner'],
  ['review', 'Review', 'reviewer'],
  ['challenge', 'Challenge', 'reviewer'],
];

/**
 * Which model runs the main steps, as the workflow has them: the step's own model, else the
 * workflow's default, else the project's agent for that step with its own default model.
 */
export function stepModels(c: Pick<SettingsView['config'], 'agent' | 'workflow'>, defaults: SettingsView['defaults'] = {}): { step: string; model: string }[] {
  const models = c.workflow.settings.models ?? {};
  return STEPS.map(([key, label, who]) => {
    const model = models[key] ?? models.default;
    const agent = c.agent[who];
    const usual = agent === 'claude-code' || agent === 'codex' ? defaults[agent] : undefined;
    return { step: label, model: model ? modelLabel(model) : usual ? `${usual.name}, ${AGENT[agent]}’s default` : `${AGENT[agent] ?? agent}, its default model` };
  });
}

/** A workflow preset's name as the Workflow page shows it: "careful" is Careful, "review-only" is Review only. */
export function presetName(preset: string): string {
  const words = preset.replace(/-/g, ' ');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}
