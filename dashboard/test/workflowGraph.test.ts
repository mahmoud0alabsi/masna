import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PipelineItem, PipelineStage, PipelineStageId, PipelineView } from '@api/types.ts';
import { defaultStep, layoutWorkflow, WF } from '../lib/workflowGraph.ts';

const ACTOR: Record<PipelineStageId, PipelineStage['actor']> = {
  request: 'you', plan: 'agent', approve: 'you', build: 'agent', review: 'agent', pr: 'factory', gate: 'factory', merge: 'factory', watch: 'factory',
};
const IDS = Object.keys(ACTOR) as PipelineStageId[];
const item = (ref: number, stuck: string | null = null): PipelineItem => ({ kind: 'pr', ref, title: `#${ref}`, since: null, stuck });

function stage(id: PipelineStageId, over: Partial<PipelineStage> = {}): PipelineStage {
  return {
    id, title: id, path: ['gate', 'merge', 'watch'].includes(id) ? 'both' : 'task', actor: ACTOR[id], does: '', on: true, off: null, config: [], now: [],
    stats: { runs: 0, ok: 0, stuck: 0, medianMs: null, costUsd: null, label: '' }, breakdown: [], recent: [], ...over,
  };
}
function view(over: Partial<Record<PipelineStageId, Partial<PipelineStage>>> = {}, prs: PipelineView['prs'] = 'mine'): PipelineView {
  return { project: 'w', repo: 'o/w', days: 30, prs, policyError: null, stages: IDS.map((id) => stage(id, over[id])) };
}

describe('workflow graph', () => {
  it('five task steps on the first row, the PR step turns down, and the PR row runs below fed by your own PRs', () => {
    const { nodes } = layoutWorkflow(view());
    const at = (id: string) => { const n = nodes.find((x) => x.id === id)!; return [n.x / WF.colW, n.y / WF.rowH]; };
    assert.deepEqual(['request', 'plan', 'approve', 'build', 'review'].map(at), [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]]);
    assert.deepEqual(at('pr'), [4, 1]);
    assert.deepEqual(['byhand', 'gate', 'merge', 'watch'].map(at), [[0, 2], [1, 2], [2, 2], [3, 2]]);
  });

  it('every stage joins the next, and your own PRs feed the gate', () => {
    const { edges } = layoutWorkflow(view());
    for (let i = 1; i < IDS.length; i++) assert.ok(edges.some((e) => e.from === IDS[i - 1] && e.to === IDS[i]), `${IDS[i - 1]}→${IDS[i]}`);
    assert.equal(edges.find((e) => e.from === 'byhand')!.to, 'gate');
    assert.equal(edges.find((e) => e.from === 'review')!.wrap, true);
    assert.equal(edges.find((e) => e.from === 'pr')!.wrap, true);
    assert.equal(edges.find((e) => e.from === 'build')!.wrap, false);
    assert.equal(edges.find((e) => e.from === 'gate')!.wrap, false);
    assert.equal(edges.find((e) => e.from === 'byhand')!.label, 'your PRs');
    assert.equal(layoutWorkflow(view({}, 'all')).edges.find((e) => e.from === 'byhand')!.label, 'every PR');
  });

  it('off stages are dashed and toned off', () => {
    const { nodes, edges } = layoutWorkflow(view({ approve: { on: false, off: 'plans go straight to build' } }));
    assert.equal(nodes.find((n) => n.id === 'approve')!.tone, 'off');
    assert.equal(edges.find((e) => e.from === 'plan' && e.to === 'approve')!.dashed, true);
    assert.equal(edges.find((e) => e.from === 'approve' && e.to === 'build')!.dashed, true);
    assert.equal(edges.find((e) => e.from === 'build' && e.to === 'review')!.dashed, false);
  });

  it('counts what waits, what is stuck, and what waits for you', () => {
    const { nodes } = layoutWorkflow(view({ merge: { now: [item(1), item(2)] }, build: { now: [item(3, 'timed out'), item(4)] }, approve: { now: [item(5)] } }));
    const n = (id: string) => nodes.find((x) => x.id === id)!;
    assert.deepEqual([n('merge').waiting, n('merge').stuck, n('merge').forYou], [2, 0, 2]);
    assert.deepEqual([n('build').waiting, n('build').stuck, n('build').forYou], [2, 1, 0]);
    assert.equal(n('approve').forYou, 1);
    assert.equal(n('build').tone, 'agent');
  });

  it('defaultStep prefers what needs you, then what is stuck, then anything moving', () => {
    assert.equal(defaultStep(view({ merge: { now: [item(1)] }, build: { now: [item(2, 'x')] } }).stages), 'merge');
    assert.equal(defaultStep(view({ build: { now: [item(2, 'x')] }, watch: { now: [item(3)] } }).stages), 'build');
    assert.equal(defaultStep(view({ watch: { now: [item(3)] } }).stages), 'watch');
    assert.equal(defaultStep(view().stages), 'request');
  });
});
