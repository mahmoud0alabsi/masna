// Which steps a project's workflow runs, what a change to it adds or drops, and the step opened
// first. Where the graph draws them is in workflowLayout.ts. Pure, so it is unit-tested.

import type { PipelineStage, PipelineStageId, PipelineView, WorkflowView } from '@api/types.ts';

type Settings = WorkflowView['settings'];

/** Steps only some workflows have; the others are always drawn, on or off. */
const OPTIONAL: Partial<Record<PipelineStageId, (s: Settings) => boolean>> = {
  plan: (s) => s.planMode !== 'off',
  approve: (s) => s.planMode !== 'off',
  'write-tests': (s) => s.buildTasks && (s.testFirst === 'separate' || s.testFirst === 'hidden'),
  visual: (s) => s.buildTasks && s.screenshots,
  challenge: (s) => s.buildTasks && s.review === 'debate',
  fix: (s) => s.buildTasks && s.fixRounds > 0,
  conflicts: (s) => s.buildTasks && s.ciFixRounds > 0,
  'pr-fixes': (s) => s.buildTasks && s.fixPrComments,
  'local-ci': (s) => s.buildTasks && s.localCi,
  'ci-fixes': (s) => s.ciFixRounds > 0 && (s.buildTasks || s.fixOwnPrCi),
  'own-pr-review': (s) => s.reviewOwnPrs,
};

/**
 * The view as it looks under these workflow settings: the saved ones, or a draft being edited, so the
 * graph follows the preset as you pick it. Only the steps that run are drawn: steps the workflow does
 * not have, and steps that are off (review off, merging outside enforce mode, the task path with the
 * pipeline off), are left out. Approve and review get a short line on how they run.
 */
export function applyWorkflow(view: PipelineView, s: Settings): PipelineView {
  const pipelineOn = view.pipelineOn ?? true;
  const tasksOn = pipelineOn && s.buildTasks;
  const taskOff = pipelineOn ? 'This workflow does not build tasks.' : 'The task pipeline is off.';
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const stages = view.stages
    .filter((st) => (OPTIONAL[st.id] ? OPTIONAL[st.id]!(s) : true))
    .filter((st) => st.path !== 'task' || s.buildTasks || !pipelineOn || (st.id === 'ci-fixes' && s.fixOwnPrCi))
    .map((st): PipelineStage => {
      switch (st.id) {
        case 'plan':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff, ...(s.planMode === 'task' ? { short: 'from your task' } : {}) };
        case 'request': case 'build': case 'pr':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff };
        case 'approve':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff, short: s.planMode === 'task' ? 'only if needed' : s.planApproval === 'skip-low-risk' ? 'low risk starts alone' : 'you sign off' };
        case 'review': {
          const on = tasksOn && s.review !== 'off';
          return {
            ...st, on, off: on ? null : tasksOn ? 'Review is off in this workflow: tests and the gate still run.' : taskOff,
            short: s.review === 'off' ? 'off' : s.fixRounds ? `${plural(s.fixRounds, 'fix round')}, P${s.blockAt}+ blocks` : `no fixes, P${s.blockAt}+ blocks`,
          };
        }
        case 'write-tests':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff, short: s.testApproval ? 'you check them' : s.testFirst === 'hidden' ? 'locked, some hidden' : 'locked' };
        case 'tests': case 'visual': {
          const on = tasksOn && !st.unavailable;
          return { ...st, on, off: on ? null : (st.unavailable ?? taskOff) };
        }
        case 'specialists': {
          const { short, config } = specialistSummary(view, s);
          const on = tasksOn && s.review !== 'off' && short !== '';
          // The engine's rows say which model they run on; who runs follows these settings.
          return { ...st, on, off: on ? null : taskOff, short, config: [...st.config, ...config] };
        }
        case 'fix':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff, short: `up to ${plural(s.fixRounds, 'round')}` };
        case 'conflicts':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff, short: 'when main moves' };
        case 'challenge':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff, short: 'argues with the review' };
        case 'pr-fixes':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff, short: 'your review comments' };
        case 'local-ci':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff, short: 'your CI, before review' };
        case 'ci-fixes': {
          const on = tasksOn || (pipelineOn && s.fixOwnPrCi);
          return { ...st, on, off: on ? null : taskOff, short: `up to ${plural(s.ciFixRounds, 'round')}` };
        }
        case 'own-pr-review':
          return { ...st, on: pipelineOn, off: pipelineOn ? null : 'The task pipeline is off.', short: 'comments on your PR' };
        default:
          return st;
      }
    });
  return visibleSteps({ ...view, stages });
}

/** Who runs at each risk level under these settings and the policy, for the Specialists step. */
function specialistSummary(view: PipelineView, s: Settings): { short: string; config: PipelineStage['config'] } {
  const policy = view.workflow?.policySpecialists;
  const name = (id: string) => view.workflow?.builtinSpecialists.find((b) => b.id === id)?.name ?? id;
  const levels = (['high', 'medium', 'low'] as const).map((level) => ({ level, ids: [...new Set([...(policy?.byTier[level] ?? []), ...(s.specialists?.[level] ?? [])])] }));
  const used = levels.filter((l) => l.ids.length).map((l) => l.level);
  const byPath = policy?.byPath ?? [];
  if (!used.length && !byPath.length) return { short: '', config: [] };
  const short = !used.length ? 'some paths' : used.length === 3 ? 'every change' : `${used.join(' and ')} risk`;
  const title = { high: 'High risk', medium: 'Medium risk', low: 'Low risk' };
  return {
    short,
    config: [
      ...levels.map((l) => ({ label: title[l.level], value: l.ids.map(name).join(', ') || 'none', edit: null })),
      ...byPath.map((r) => ({ label: r.glob, value: r.lenses.map(name).join(', '), edit: null })),
    ],
  };
}

/** What a workflow change does to the graph: steps it adds, steps it drops, and steps that run differently. */
export function stepDiff(from: PipelineView, to: PipelineView): { added: Set<PipelineStageId>; changed: Set<PipelineStageId>; removed: PipelineStage[] } {
  const was = new Map(from.stages.filter((s) => s.on).map((s) => [s.id, s]));
  const now = to.stages.filter((s) => s.on);
  const ids = new Set(now.map((s) => s.id));
  return {
    added: new Set(now.filter((s) => !was.has(s.id)).map((s) => s.id)),
    changed: new Set(now.filter((s) => was.has(s.id) && (was.get(s.id)!.short ?? '') !== (s.short ?? '')).map((s) => s.id)),
    removed: [...was.values()].filter((s) => !ids.has(s.id)),
  };
}

/** The view with only the steps that run. */
export function visibleSteps(view: PipelineView): PipelineView {
  return { ...view, stages: view.stages.filter((s) => s.on) };
}

export type StepTone = 'you' | 'agent' | 'factory' | 'off';
export interface StepNode {
  stage: PipelineStage;
  tone: StepTone;
  waiting: number;
  stuck: number;
  /** Items here that wait for a person: plans to approve, PRs the gate stopped. */
  forYou: number;
}

export function counts(s: PipelineStage): Pick<StepNode, 'waiting' | 'stuck' | 'forYou'> {
  const stuck = s.now.filter((i) => i.stuck).length;
  const moving = s.now.length - stuck;
  // The merge step holds exactly the PRs the gate left for a person.
  return { waiting: s.now.length, stuck, forYou: s.actor === 'you' || s.id === 'merge' ? moving : 0 };
}

export const stepNode = (s: PipelineStage): StepNode => ({ stage: s, tone: s.on ? s.actor : 'off', ...counts(s) });

/** The step to open first: what waits for you, else what is stuck, else anything moving, else the start. */
export function defaultStep(stages: PipelineStage[]): PipelineStageId {
  const c = stages.map((s) => ({ s, ...counts(s) }));
  return (c.find((x) => x.forYou > 0) ?? c.find((x) => x.stuck > 0) ?? c.find((x) => x.waiting > 0))?.s.id ?? stages[0]?.id ?? 'request';
}
