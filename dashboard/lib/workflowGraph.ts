// A project's workflow as a graph: the task steps on one row, the steps every PR takes on the row
// below, and the PRs you open by hand feeding the gate. Pure, so the layout and the step chosen first are unit-tested.

import type { PipelineStage, PipelineStageId, PipelineView } from '@api/types.ts';

export const WF = { colW: 200, rowH: 150, nodeW: 168, nodeH: 92 };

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
  /** Goes down from the end of the task row to the start of the PR row. */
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
  // The PR row ends under the task row, so the whole graph is as wide as the longer row.
  const start = Math.max(0, task.length - both.length);
  const node = (s: PipelineStage, col: number, row: number): StepNode => ({ id: s.id, x: col * WF.colW, y: row * WF.rowH, stage: s, tone: s.on ? s.actor : 'off', ...counts(s) });
  const nodes: StepNode[] = [...task.map((s, i) => node(s, i, 0)), ...both.map((s, i) => node(s, start + i, 1))];
  const edges: StepEdge[] = [];
  const order = [...task, ...both];
  for (let i = 1; i < order.length; i++) {
    const a = order[i - 1];
    const b = order[i];
    edges.push({ id: `${a.id}-${b.id}`, from: a.id, to: b.id, dashed: !a.on || !b.on, wrap: a.path !== b.path });
  }
  const gate = both[0];
  if (gate && start > 0) {
    nodes.push({ id: 'byhand', x: (start - 1) * WF.colW, y: WF.rowH, stage: null, tone: 'you', waiting: 0, stuck: 0, forYou: 0 });
    edges.push({ id: `byhand-${gate.id}`, from: 'byhand', to: gate.id, label: view.prs === 'all' ? 'every PR' : 'your PRs', dashed: !gate.on, wrap: false });
  }
  return { nodes, edges };
}

/** The step to open first: what waits for you, else what is stuck, else anything moving, else the start. */
export function defaultStep(stages: PipelineStage[]): PipelineStageId {
  const c = stages.map((s) => ({ s, ...counts(s) }));
  return (c.find((x) => x.forYou > 0) ?? c.find((x) => x.stuck > 0) ?? c.find((x) => x.waiting > 0))?.s.id ?? 'request';
}
