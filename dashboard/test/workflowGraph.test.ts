import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PipelineItem, PipelineStage, PipelineStageId, PipelineView } from '@api/types.ts';
import { applyWorkflow, defaultStep, stepDiff, stepNode } from '../lib/workflowGraph.ts';

const ACTOR: Record<PipelineStageId, PipelineStage['actor']> = {
  request: 'you', plan: 'agent', approve: 'you', 'write-tests': 'agent', build: 'agent', tests: 'factory', 'local-ci': 'factory', visual: 'factory', review: 'agent', specialists: 'agent', challenge: 'agent', fix: 'agent', pr: 'factory', 'pr-fixes': 'agent', conflicts: 'agent', 'ci-fixes': 'agent', 'own-pr-review': 'agent', gate: 'factory', merge: 'factory', watch: 'factory',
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
  it('counts what waits, what is stuck, and what waits for you', () => {
    const v = view({ merge: { now: [item(1), item(2)] }, build: { now: [item(3, 'timed out'), item(4)] }, approve: { now: [item(5)] } });
    const n = (id: string) => stepNode(v.stages.find((s) => s.id === id)!);
    assert.deepEqual([n('merge').waiting, n('merge').stuck, n('merge').forYou], [2, 0, 2]);
    assert.deepEqual([n('build').waiting, n('build').stuck, n('build').forYou], [2, 1, 0]);
    assert.equal(n('approve').forYou, 1);
    assert.equal(n('build').tone, 'agent');
    assert.equal(stepNode(stage('tests', { on: false })).tone, 'off');
  });

  it('defaultStep prefers what needs you, then what is stuck, then anything moving', () => {
    assert.equal(defaultStep(view({ merge: { now: [item(1)] }, build: { now: [item(2, 'x')] } }).stages), 'merge');
    assert.equal(defaultStep(view({ build: { now: [item(2, 'x')] }, watch: { now: [item(3)] } }).stages), 'build');
    assert.equal(defaultStep(view({ watch: { now: [item(3)] } }).stages), 'watch');
    assert.equal(defaultStep(view().stages), 'request');
  });

  const full = (): PipelineView => ({ ...view(), stages: ALL.map((id) => stage(id)) });
  const SET = {
    standard: { buildTasks: true, planApproval: 'always', review: 'single', challenger: null, fixRounds: 2, blockAt: 4, screenshots: true, testFirst: 'off', testApproval: false, guardTests: true, specialistsEveryRound: false, localCi: false, memory: true, fixPrComments: false, ciFixRounds: 2, fixOwnPrCi: false, reviewOwnPrs: false, maxReviewLines: null, reviewTests: 3, models: {} },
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

  it('steps that are off are not drawn: review off, merge and watch outside enforce mode', () => {
    const v = applyWorkflow(full(), S({ review: 'off', fixRounds: 0 }));
    assert.ok(!ids(v).includes('review'));
    const observe = { ...full(), stages: full().stages.map((s) => (s.id === 'merge' || s.id === 'watch' ? { ...s, on: false, off: 'observe mode' } : s)) };
    assert.deepEqual(ids(applyWorkflow(observe, S())), ['request', 'plan', 'approve', 'build', 'review', 'pr', 'gate']);
  });

  it('draws the checks and the fix loops only where the workflow runs them', () => {
    const every = (over: Partial<Record<PipelineStageId, Partial<PipelineStage>>> = {}): PipelineView => ({
      ...view(),
      stages: (['build', 'tests', 'local-ci', 'visual', 'review', 'fix', 'pr', 'conflicts', 'ci-fixes', 'gate'] as PipelineStageId[]).map((id) => stage(id, over[id])),
    });
    assert.deepEqual(ids(applyWorkflow(every(), S({ localCi: true }))), ['build', 'tests', 'local-ci', 'visual', 'review', 'fix', 'pr', 'conflicts', 'ci-fixes', 'gate']);
    assert.deepEqual(ids(applyWorkflow(every(), S({ screenshots: false, fixRounds: 0, ciFixRounds: 0 }))), ['build', 'tests', 'review', 'pr', 'gate']);
    // A project that cannot run a check does not get it back by changing the workflow.
    const no = every({ tests: { on: false, unavailable: 'No test_command in the policy.' }, visual: { on: false, unavailable: 'no screenshots' } });
    assert.deepEqual(ids(applyWorkflow(no, S({ fixRounds: 0, ciFixRounds: 0 }))), ['build', 'review', 'pr', 'gate']);
    assert.deepEqual(ids(applyWorkflow(every(), S({ buildTasks: false, fixOwnPrCi: true }))), ['ci-fixes', 'gate']);
  });

  it('with the task pipeline off, the task path is not drawn whatever the workflow', () => {
    const v = applyWorkflow({ ...full(), pipelineOn: false }, S());
    assert.deepEqual(ids(v), ['gate', 'merge', 'watch']);
  });

  it('draws a specialists step after the review when the workflow or the policy asks for any', () => {
    const builtinSpecialists = [{ id: 'security', name: 'Security', focus: '' }, { id: 'tests', name: 'Tests', focus: '' }];
    const base = view();
    const steps = [...IDS.slice(0, 5), 'specialists' as const, ...IDS.slice(5)].map((id) => stage(id));
    const v = (byTier: object, byPath: object[] = []) => ({ ...base, stages: steps, workflow: { builtinSpecialists, policySpecialists: { byTier, byPath, custom: {} } } }) as unknown as PipelineView;
    const step = (x: PipelineView) => x.stages.find((s) => s.id === 'specialists');
    assert.equal(step(applyWorkflow(v({}), S())), undefined);
    assert.equal(step(applyWorkflow(v({ high: ['security'] }), S({ review: 'off' }))), undefined);
    const added = step(applyWorkflow(v({ high: ['security'] }), S({ specialists: { medium: ['tests', 'pay'], custom: { pay: 'money' } } })))!;
    assert.equal(added.short, 'high and medium risk');
    assert.deepEqual(added.config.map((c) => [c.label, c.value]), [['High risk', 'Security'], ['Medium risk', 'Tests, pay'], ['Low risk', 'none']]);
    const paths = step(applyWorkflow(v({}, [{ glob: 'db/**', lenses: ['tests'] }]), S()))!;
    assert.equal(paths.short, 'some paths');
    assert.deepEqual(paths.config.at(-1), { label: 'db/**', value: 'Tests', edit: null });
    const every = step(applyWorkflow(v({}), S({ specialists: { high: ['tests'], medium: ['tests'], low: ['tests'] } })))!;
    assert.equal(every.short, 'every change');
    const d = stepDiff(applyWorkflow(v({}), S()), applyWorkflow(v({}), S({ specialists: { high: ['tests'] } })));
    assert.deepEqual([[...d.added], step(applyWorkflow(v({}), S({ specialists: { high: ['tests'] } })))!.short], [['specialists'], 'high risk']);
  });
});
