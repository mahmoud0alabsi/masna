import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PipelineItem, PipelineStage, PipelineStageId, PipelineView } from '@api/types.ts';
import { applyWorkflow, defaultStep, layoutWorkflow, stepDiff, WF } from '../lib/workflowGraph.ts';

const ACTOR: Record<PipelineStageId, PipelineStage['actor']> = {
  request: 'you', plan: 'agent', approve: 'you', build: 'agent', 'local-ci': 'factory', review: 'agent', challenge: 'agent', pr: 'factory', 'pr-fixes': 'agent', 'ci-fixes': 'agent', 'own-pr-review': 'agent', gate: 'factory', merge: 'factory', watch: 'factory',
};
/** The steps every workflow draws; the optional ones are added where a test needs them. */
const IDS: PipelineStageId[] = ['request', 'plan', 'approve', 'build', 'review', 'pr', 'gate', 'merge', 'watch'];
const ALL: PipelineStageId[] = ['request', 'plan', 'approve', 'build', 'review', 'challenge', 'pr', 'pr-fixes', 'own-pr-review', 'gate', 'merge', 'watch'];
const item = (ref: number, stuck: string | null = null): PipelineItem => ({ kind: 'pr', ref, title: `#${ref}`, since: null, stuck });

function stage(id: PipelineStageId, over: Partial<PipelineStage> = {}): PipelineStage {
  return {
    id, title: id, path: ['own-pr-review', 'gate', 'merge', 'watch'].includes(id) ? 'both' : 'task', actor: ACTOR[id], does: '', on: true, off: null, config: [], now: [],
    stats: { runs: 0, ok: 0, stuck: 0, medianMs: null, costUsd: null, label: '' }, breakdown: [], recent: [], ...over,
  };
}
function view(over: Partial<Record<PipelineStageId, Partial<PipelineStage>>> = {}, prs: PipelineView['prs'] = 'mine'): PipelineView {
  return { project: 'w', repo: 'o/w', days: 30, prs, policyError: null, pipelineOn: true, stages: IDS.map((id) => stage(id, over[id])) };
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

  const full = (): PipelineView => ({ ...view(), stages: ALL.map((id) => stage(id)) });
  const SET = {
    standard: { buildTasks: true, planApproval: 'always', review: 'single', challenger: null, fixRounds: 2, blockAt: 4, screenshots: true, localCi: false, fixPrComments: false, ciFixRounds: 2, fixOwnPrCi: false, reviewOwnPrs: false, maxReviewLines: null, models: {} },
  } as const;
  const S = (over: Partial<Record<string, unknown>> = {}) => ({ ...SET.standard, ...over }) as any;
  const ids = (v: PipelineView) => v.stages.map((s) => s.id);

  it('the graph follows the workflow: Standard, Careful, Fast and Review only draw different steps', () => {
    assert.deepEqual(ids(applyWorkflow(full(), S())), IDS);
    const careful = applyWorkflow(full(), S({ review: 'debate', fixRounds: 3, fixPrComments: true }));
    assert.deepEqual(ids(careful), ['request', 'plan', 'approve', 'build', 'review', 'challenge', 'pr', 'pr-fixes', 'gate', 'merge', 'watch']);
    assert.equal(careful.stages.find((s) => s.id === 'review')!.short, '3 fix rounds, P4+ blocks');
    const fast = applyWorkflow(full(), S({ planApproval: 'skip-low-risk', fixRounds: 1, blockAt: 5 }));
    assert.equal(fast.stages.find((s) => s.id === 'approve')!.short, 'low risk starts alone');
    assert.equal(fast.stages.find((s) => s.id === 'review')!.short, '1 fix round, P5+ blocks');
    const ro = applyWorkflow(full(), S({ buildTasks: false, review: 'debate', fixRounds: 0, reviewOwnPrs: true }));
    assert.deepEqual(ids(ro), ['own-pr-review', 'gate', 'merge', 'watch']);
  });

  it('says which steps a workflow change adds, drops or runs differently', () => {
    const standard = applyWorkflow(full(), S());
    const careful = applyWorkflow(full(), S({ review: 'debate', fixRounds: 3, fixPrComments: true }));
    const d = stepDiff(standard, careful);
    assert.deepEqual([...d.added].sort(), ['challenge', 'pr-fixes']);
    assert.deepEqual([...d.changed], ['review']);
    assert.deepEqual(d.removed, []);
    const back = stepDiff(careful, standard);
    assert.deepEqual(back.removed.map((s) => s.id), ['challenge', 'pr-fixes']);
    assert.equal(back.added.size, 0);
    const none = stepDiff(standard, standard);
    assert.equal(none.added.size + none.changed.size + none.removed.length, 0);
  });

  it('a longer task path widens the first row, and with no task path the PR row is the only one', () => {
    const careful = layoutWorkflow(applyWorkflow(full(), S({ review: 'debate', fixPrComments: true })));
    const at = (g: typeof careful, id: string) => { const n = g.nodes.find((x) => x.id === id)!; return [n.x / WF.colW, n.y / WF.rowH]; };
    assert.deepEqual(at(careful, 'pr'), [6, 0]);
    assert.deepEqual(at(careful, 'pr-fixes'), [6, 1]);
    assert.deepEqual(at(careful, 'gate'), [1, 2]);
    const ro = layoutWorkflow(applyWorkflow(full(), S({ buildTasks: false, reviewOwnPrs: true })));
    assert.deepEqual(['byhand', 'own-pr-review', 'gate', 'merge', 'watch'].map((id) => at(ro, id)), [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]]);
    assert.equal(ro.edges.find((e) => e.from === 'byhand')!.to, 'own-pr-review');
  });

  it('steps that are off are not drawn: review off, merge and watch outside enforce mode', () => {
    const v = applyWorkflow(full(), S({ review: 'off', fixRounds: 0 }));
    assert.ok(!ids(v).includes('review'));
    const observe = { ...full(), stages: full().stages.map((s) => (s.id === 'merge' || s.id === 'watch' ? { ...s, on: false, off: 'observe mode' } : s)) };
    assert.deepEqual(ids(applyWorkflow(observe, S())), ['request', 'plan', 'approve', 'build', 'review', 'pr', 'gate']);
  });

  it('with the task pipeline off, the task path is not drawn whatever the workflow', () => {
    const v = applyWorkflow({ ...full(), pipelineOn: false }, S());
    assert.deepEqual(ids(v), ['gate', 'merge', 'watch']);
  });
});
