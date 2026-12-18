// A project's workflow as a graph: up to five task steps on the first row, the rest turning down
// the last column, then the steps every PR takes on a row of their own with the PRs you open by
// hand feeding the gate. Pure, so the layout and the step chosen first are unit-tested.

import type { PipelineStage, PipelineStageId, PipelineView, WorkflowView } from '@api/types.ts';

export const WF = { colW: 176, rowH: 140, nodeW: 152, nodeH: 96, perRow: 5 };

type Settings = WorkflowView['settings'];

/** Steps only some workflows have; the others are always drawn, on or off. */
const OPTIONAL: Partial<Record<PipelineStageId, (s: Settings) => boolean>> = {
  challenge: (s) => s.buildTasks && s.review === 'debate',
  'pr-fixes': (s) => s.buildTasks && s.fixPrComments,
  'local-ci': (s) => s.buildTasks && s.localCi,
  'ci-fixes': (s) => s.buildTasks && s.ciFixRounds > 0,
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
    .filter((st) => st.path !== 'task' || s.buildTasks || !pipelineOn)
    .map((st): PipelineStage => {
      switch (st.id) {
        case 'request': case 'plan': case 'build': case 'pr':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff };
        case 'approve':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff, short: s.planApproval === 'skip-low-risk' ? 'low risk starts alone' : 'you sign off' };
        case 'review': {
          const on = tasksOn && s.review !== 'off';
          return {
            ...st, on, off: on ? null : tasksOn ? 'Review is off in this workflow: tests and the gate still run.' : taskOff,
            short: s.review === 'off' ? 'off' : s.fixRounds ? `${plural(s.fixRounds, 'fix round')}, P${s.blockAt}+ blocks` : `no fixes, P${s.blockAt}+ blocks`,
          };
        }
        case 'challenge':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff, short: 'argues with the review' };
        case 'pr-fixes':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff, short: 'your review comments' };
        case 'local-ci':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff, short: 'your CI, before review' };
        case 'ci-fixes':
          return { ...st, on: tasksOn, off: tasksOn ? null : taskOff, short: `up to ${plural(s.ciFixRounds, 'round')}` };
        case 'own-pr-review':
          return { ...st, on: pipelineOn, off: pipelineOn ? null : 'The task pipeline is off.', short: 'comments on your PR' };
        default:
          return st;
      }
    });
  return visibleSteps({ ...view, stages });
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
  id: PipelineStageId | 'byhand';
  x: number;
  y: number;
  stage: PipelineStage | null;
  tone: StepTone;
  waiting: number;
  stuck: number;
  /** Items here that wait for a person: plans to approve, PRs the gate stopped. */
  forYou: number;
}
export interface StepEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  dashed: boolean;
  /** Goes down a row: from the end of the task row, or into the PR row. */
  wrap: boolean;
}

function counts(s: PipelineStage): Pick<StepNode, 'waiting' | 'stuck' | 'forYou'> {
  const stuck = s.now.filter((i) => i.stuck).length;
  const moving = s.now.length - stuck;
  // The merge step holds exactly the PRs the gate left for a person.
  return { waiting: s.now.length, stuck, forYou: s.actor === 'you' || s.id === 'merge' ? moving : 0 };
}

export function layoutWorkflow(view: PipelineView): { nodes: StepNode[]; edges: StepEdge[] } {
  const task = view.stages.filter((s) => s.path === 'task');
  const both = view.stages.filter((s) => s.path === 'both');
  // One step turns down the last column, so a longer task path (Careful) gets a wider first row.
  const top = Math.min(task.length, Math.max(WF.perRow, task.length - 1));
  const prRow = task.length ? Math.max(1, task.length - top + 1) : 0;
  const node = (s: PipelineStage, col: number, row: number): StepNode => ({ id: s.id, x: col * WF.colW, y: row * WF.rowH, stage: s, tone: s.on ? s.actor : 'off', ...counts(s) });
  const nodes: StepNode[] = [
    ...task.map((s, i) => (i < top ? node(s, i, 0) : node(s, top - 1, i - top + 1))),
    ...both.map((s, i) => node(s, i + 1, prRow)),
  ];
  const row = new Map(nodes.map((n) => [n.id, n.y]));
  const edges: StepEdge[] = [];
  const order = [...task, ...both];
  for (let i = 1; i < order.length; i++) {
    const a = order[i - 1];
    const b = order[i];
    edges.push({ id: `${a.id}-${b.id}`, from: a.id, to: b.id, dashed: !a.on || !b.on, wrap: row.get(a.id) !== row.get(b.id) });
  }
  const first = both[0];
  if (first) {
    nodes.push({ id: 'byhand', x: 0, y: prRow * WF.rowH, stage: null, tone: 'you', waiting: 0, stuck: 0, forYou: 0 });
    edges.push({ id: `byhand-${first.id}`, from: 'byhand', to: first.id, label: view.prs === 'all' ? 'every PR' : 'your PRs', dashed: !first.on, wrap: false });
  }
  return { nodes, edges };
}

/** The step to open first: what waits for you, else what is stuck, else anything moving, else the start. */
export function defaultStep(stages: PipelineStage[]): PipelineStageId {
  const c = stages.map((s) => ({ s, ...counts(s) }));
  return (c.find((x) => x.forYou > 0) ?? c.find((x) => x.stuck > 0) ?? c.find((x) => x.waiting > 0))?.s.id ?? stages[0]?.id ?? 'request';
}
