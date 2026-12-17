// A project's workflow as a graph: one node per step, left to right, plus the PRs you open by
// hand feeding the gate. Pure, so the layout and the step chosen first are unit-tested.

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
}

function counts(s: PipelineStage): Pick<StepNode, 'waiting' | 'stuck' | 'forYou'> {
  const stuck = s.now.filter((i) => i.stuck).length;
  const moving = s.now.length - stuck;
  // The merge step holds exactly the PRs the gate left for a person.
  return { waiting: s.now.length, stuck, forYou: s.actor === 'you' || s.id === 'merge' ? moving : 0 };
}

export function layoutWorkflow(view: PipelineView): { nodes: StepNode[]; edges: StepEdge[] } {
  const nodes: StepNode[] = view.stages.map((s, i) => ({ id: s.id, x: i * WF.colW, y: 0, stage: s, tone: s.on ? s.actor : 'off', ...counts(s) }));
  const edges: StepEdge[] = [];
  for (let i = 1; i < view.stages.length; i++) {
    const a = view.stages[i - 1];
    const b = view.stages[i];
    edges.push({ id: `${a.id}-${b.id}`, from: a.id, to: b.id, dashed: !a.on || !b.on });
  }
  const pr = nodes.find((n) => n.id === 'pr');
  const gate = view.stages.find((s) => s.id === 'gate');
  if (pr && gate) {
    nodes.push({ id: 'byhand', x: pr.x, y: WF.rowH, stage: null, tone: 'you', waiting: 0, stuck: 0, forYou: 0 });
    edges.push({ id: 'byhand-gate', from: 'byhand', to: 'gate', label: view.prs === 'all' ? 'every PR' : 'your PRs', dashed: !gate.on });
  }
  return { nodes, edges };
}

/** The step to open first: what waits for you, else what is stuck, else anything moving, else the start. */
export function defaultStep(stages: PipelineStage[]): PipelineStageId {
  const c = stages.map((s) => ({ s, ...counts(s) }));
  return (c.find((x) => x.forYou > 0) ?? c.find((x) => x.stuck > 0) ?? c.find((x) => x.waiting > 0))?.s.id ?? 'request';
}
