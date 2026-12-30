// The three cards under the workflow graph: what needs you (the gate's rule for each risk tier),
// who does each step (the agent or model the workflow gives it), and the chip that names the
// preset. Pure, so each sentence is unit-tested.

import type { ProjectSummary, WorkflowView } from '@api/types.ts';
import { modelLabel } from './format.ts';
import { activeSteps, AGENT_NAME, stepAgent, stepModel, type ModelStep, type Settings } from './workflowEdit.ts';

/** How many clean merges a tier needs before it may merge without a person (GRADUATION in src/outcomes.ts). */
export const CLEAN_MERGES_NEEDED = 30;

export interface TierRule {
  tier: 'low' | 'medium' | 'high';
  title: string;
  text: string;
  /** How far the tier is towards merging without you, 0 to 100. Absent for high risk, which never does. */
  progress?: number;
}

/** What the record says about one tier: the fields of the report's tier stats this card reads. */
export interface TierRecord {
  tier: string;
  settled: number;
  objections: number;
  reverts: number;
  graduates: boolean;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * The gate's rule for each risk tier, in the words of who merges. A tier merges without you only
 * when the project enforces, the tier is switched on and auto-merging is not stopped; until then
 * the card says how many of the 30 clean merges it needs are on record.
 */
export function tierRules(p: Pick<ProjectSummary, 'mode' | 'tiersOn' | 'killed'>, records: TierRecord[] | null): TierRule[] {
  const rule = (tier: 'low' | 'medium'): TierRule => {
    const r = records?.find((x) => x.tier === tier);
    const settled = r?.settled ?? 0;
    const of = `${settled} of ${CLEAN_MERGES_NEEDED}`;
    const progress = Math.min(100, Math.round((settled / CLEAN_MERGES_NEEDED) * 100));
    const known = records !== null;
    const base = { tier, ...(known ? { progress } : {}) };
    if (p.mode !== 'enforce') return { ...base, title: 'You merge', text: `Masna only reports on this project.${known ? ` ${of} would have merged untouched so far.` : ''}` };
    if (p.tiersOn.includes(tier)) {
      if (p.killed) return { ...base, title: 'You merge, while auto-merging is stopped', text: 'Switched on, but all auto-merging is stopped for now.' };
      return { ...base, title: 'Merges without you', text: `Switched on.${known ? ` ${of} clean merges recorded so far.` : ''}` };
    }
    if (r?.graduates) return { ...base, title: 'You merge, though it is ready', text: `${count(settled, 'clean merge')} recorded. You can switch it on in Settings.` };
    const trouble = (r?.objections ?? 0) + (r?.reverts ?? 0);
    if (r && trouble > 0) return { ...base, title: 'You merge', text: `${of} merged untouched, with ${count(r.objections, 'change request')} and ${count(r.reverts, 'revert')} on record.` };
    return { ...base, title: 'You merge, for now', text: known ? `${of} merged untouched: on its way to merging without you.` : 'Not switched on.' };
  };
  return [rule('low'), rule('medium'), { tier: 'high', title: 'Always you', text: 'A change over the small-change limit, or one that touches files a rule rates high, waits for a person.' }];
}

/** "Preset: Careful, with 4 changes": the preset, and how many settings were changed on top of it. */
export function presetChip(w: Pick<WorkflowView, 'name' | 'customized'>): string {
  const n = w.customized.length;
  return `Preset: ${w.name}${n ? `, with ${count(n, 'change')}` : ''}`;
}

/** The rows of "Who does each step", in the order work happens. Steps that share an answer share a row. */
const WHO: { label: string; steps: ModelStep[] }[] = [
  { label: 'Plan', steps: ['plan'] },
  { label: 'Write tests', steps: ['tests'] },
  { label: 'Build', steps: ['build'] },
  { label: 'Fix', steps: ['fix', 'pr_comments', 'ci_fix', 'conflict'] },
  { label: 'Review', steps: ['review'] },
  { label: 'Challenge', steps: ['challenge'] },
];

type WhoView = Pick<WorkflowView, 'agents' | 'modelChoices'> & Partial<Pick<WorkflowView, 'defaults'>>;

/** A model by the name people know it by: the list's own name, else the id without its provider. */
function modelName(v: WhoView, agent: keyof WorkflowView['modelChoices'], id: string): string {
  const listed = v.modelChoices[agent]?.find((m) => m.id === id)?.name;
  if (listed) return listed;
  const bare = modelLabel(id);
  return bare === id ? id.replace(/^[^/]+\//, '') : bare;
}

/**
 * Which model (or, when none was picked, which agent's own default) does each step that is on in
 * this workflow. Neighbouring rows with the same answer are joined ("Build, fix"); the review row
 * also says how many specialist reviewers the workflow adds, and at which risk.
 */
export function whoDoesEachStep(v: WhoView, s: Settings): { label: string; who: string }[] {
  const on = new Set(activeSteps(s));
  const who = (step: ModelStep): string => {
    const agent = stepAgent(v, s, step);
    const model = stepModel(s, step, agent);
    if (model) return modelName(v, agent, model);
    const usual = agent === 'opencode' ? undefined : v.defaults?.[agent];
    return usual ? `${usual.name}, ${AGENT_NAME[agent]}’s default` : `${AGENT_NAME[agent]}, its default model`;
  };
  const rows: { label: string; who: string }[] = [];
  for (const g of WHO) {
    const steps = g.steps.filter((x) => on.has(x));
    if (!steps.length) continue;
    // A group whose steps differ (a fix on another model than a CI fix) says the most common one first.
    const answers = [...new Set(steps.map(who))];
    let text = answers.join(', ');
    if (g.label === 'Review') {
      const extra = (['high', 'medium', 'low'] as const).map((tier) => [tier, s.specialists?.[tier]?.length ?? 0] as const).filter(([, n]) => n > 0);
      if (extra.length) text += `, ${extra.map(([tier, n], i) => `${i === 0 ? count(n, 'specialist') : n} on ${tier} risk`).join(', ')}`;
      // Said only when they differ: the policy may ask for specialists the workflow adds none to.
      if (s.models?.specialists) text += ` (${extra.length ? '' : 'specialists '}on ${who('specialists')})`;
    }
    const last = rows.at(-1);
    if (last && last.who === text && g.label !== 'Review' && g.label !== 'Challenge') last.label = `${last.label}, ${g.label.toLowerCase()}`;
    else rows.push({ label: g.label, who: text });
  }
  return rows;
}
