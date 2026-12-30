import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HistoryStep, TaskRow } from '@api/types.ts';
import { groupHistory, STAGE_TITLES, stageLabel, stageOrder, stagesFor, stageTone, taskOutcome, type StageInput } from '../lib/pipeline.ts';

const base: StageInput = { state: 'new', resumeState: null, fixRounds: 0, fixGrant: 2, prNumber: null, linearKey: null, approvedBy: null };
const states = (o: Partial<StageInput>) => stagesFor({ ...base, ...o }).map((s) => s.state);
const facts = (o: Partial<StageInput>) => stagesFor({ ...base, ...o }).map((s) => s.fact);
const step = (stage: HistoryStep['stage'], at: string, kind: HistoryStep['kind'] = 'done'): HistoryStep => ({ at, stage, kind, actor: 'Factory', text: stage, links: [] });
const t = (h: string) => `2026-12-13T${h}:00Z`;

describe('pipeline stages', () => {
  it('has eight stages in order with plain titles', () => {
    const s = stagesFor(base);
    assert.deepEqual(s.map((x) => x.id), ['request', 'plan', 'approve', 'build', 'review', 'pr', 'merge', 'watch']);
    assert.deepEqual(s.map((x) => x.title), ['Request', 'Plan', 'Approve', 'Build', 'Review', 'PR', 'Merge', 'Watch']);
    assert.equal(STAGE_TITLES.pr, 'PR');
  });
  it('follows the task through the pipeline', () => {
    assert.deepEqual(states({ state: 'new' }), ['now', 'todo', 'todo', 'todo', 'todo', 'todo', 'todo', 'todo']);
    assert.deepEqual(states({ state: 'planning' }), ['done', 'now', 'todo', 'todo', 'todo', 'todo', 'todo', 'todo']);
    assert.deepEqual(states({ state: 'plan_review' }), ['done', 'done', 'needs', 'todo', 'todo', 'todo', 'todo', 'todo']);
    assert.equal(facts({ state: 'plan_review' })[2], 'you');
    assert.deepEqual(states({ state: 'building', approvedBy: 'sam@x.com' }), ['done', 'done', 'done', 'now', 'todo', 'todo', 'todo', 'todo']);
    assert.equal(facts({ state: 'building', approvedBy: 'sam@x.com' })[2], 'you');
    assert.deepEqual(states({ state: 'fixing' }), ['done', 'done', 'done', 'done', 'now', 'todo', 'todo', 'todo']);
    assert.equal(facts({ state: 'fixing' })[4], 'fix 1/2');
    assert.deepEqual(states({ state: 'pr_open', prNumber: 12 }), ['done', 'done', 'done', 'done', 'done', 'now', 'todo', 'todo']);
    assert.equal(facts({ state: 'pr_open', prNumber: 12 })[5], '#12');
  });
  it('shows the merge and the watch after it', () => {
    const merged = { state: 'done' as const, prNumber: 12, mergedBy: 'factory' as const };
    assert.deepEqual(states({ ...merged, watch: { status: 'watching' } }), ['done', 'done', 'done', 'done', 'done', 'done', 'done', 'now']);
    assert.deepEqual(facts({ ...merged, watch: { status: 'watching' } }).slice(6), ['Masna', 'watching']);
    assert.deepEqual(stagesFor({ ...base, ...merged, watch: { status: 'clean' } })[7], { id: 'watch', title: 'Watch', state: 'done', fact: 'clear' });
    assert.deepEqual(stagesFor({ ...base, ...merged, watch: { status: 'reverted' } })[7], { id: 'watch', title: 'Watch', state: 'stuck', fact: 'reverted' });
    assert.equal(stagesFor({ ...base, ...merged, watch: null })[7].state, 'skipped');
    assert.equal(facts({ ...merged, mergedBy: 'person' })[6], 'you');
  });
  it('does not mark a merged task\'s unrun stages as done', () => {
    const merged = { state: 'done' as const, prNumber: 12, mergedBy: 'person' as const, watch: null };
    const history = [step('merge', t('11:00')), step('pr', t('10:50')), step('request', t('10:00'))];
    assert.deepEqual(stagesFor({ ...base, ...merged, history }).map((s) => [s.id, s.state]), [
      ['request', 'done'], ['plan', 'skipped'], ['approve', 'skipped'], ['build', 'skipped'], ['review', 'skipped'], ['pr', 'done'], ['merge', 'done'], ['watch', 'skipped'],
    ]);
  });
  it('skips the stages a finished task never reached', () => {
    const toBuild = [step('build', t('10:30')), step('approve', t('10:20')), step('plan', t('10:10')), step('request', t('10:00'))];
    assert.deepEqual(states({ state: 'done', history: [step('merge', t('11:00')), ...toBuild] }), ['done', 'done', 'done', 'done', 'skipped', 'skipped', 'skipped', 'skipped']);
    const cancelled = [step('build', t('10:40'), 'info'), step('build', t('10:31'), 'info'), ...toBuild.slice(1)];
    assert.deepEqual(states({ state: 'cancelled', history: cancelled }), ['done', 'done', 'done', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped']);
    assert.deepEqual(states({ state: 'cancelled' }), ['done', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped']);
  });
  it('does not show a merge for a task marked done with its PR unmerged', () => {
    assert.deepEqual(states({ state: 'done', prNumber: 9 }), ['done', 'done', 'done', 'done', 'done', 'done', 'skipped', 'skipped']);
    assert.equal(taskOutcome({ state: 'done', prNumber: 9, stuckReason: null }), 'Marked done');
  });
  it('labels every stage in words, not only by colour', () => {
    const s = stagesFor({ ...base, state: 'building', approvedBy: 'sam@x.com' });
    assert.deepEqual(s.map(stageLabel), ['dashboard', 'done', 'you', 'now', 'not yet', 'not yet', 'not yet', 'not yet']);
    assert.equal(stageLabel(stagesFor({ ...base, state: 'done' })[6]), 'skipped');
    assert.equal(stageLabel(stagesFor({ ...base, state: 'plan_review' })[2]), 'you');
  });
  it('marks where a stuck task stopped', () => {
    assert.deepEqual(states({ state: 'stuck', resumeState: 'fixing' }), ['done', 'done', 'done', 'done', 'stuck', 'todo', 'todo', 'todo']);
    assert.equal(facts({ state: 'stuck', resumeState: 'fixing' })[4], 'stuck');
    const h = [step('build', t('10:30'), 'info'), step('plan', t('10:10'))];
    assert.equal(stagesFor({ ...base, state: 'stuck', history: h })[3].state, 'stuck');
    assert.equal(stagesFor({ ...base, state: 'stuck' })[1].state, 'stuck');
  });
  it('names where the request came from', () => {
    assert.equal(facts({})[0], 'dashboard');
    assert.equal(facts({ linearKey: 'PER-4' })[0], 'PER-4');
  });
  it('maps each state to a light', () => {
    assert.deepEqual((['done', 'now', 'needs', 'stuck', 'skipped', 'todo'] as const).map(stageTone), ['done', 'working', 'needs', 'stuck', 'idle', 'idle']);
  });
});

describe('stages follow the task\'s workflow', () => {
  const STD = { buildTasks: true, planMode: 'write', planApproval: 'always', review: 'single', challenger: null, fixRounds: 2, blockAt: 4, screenshots: true, testFirst: 'off', testApproval: false, guardTests: true, specialistsEveryRound: false, localCi: false, memory: true, fixPrComments: false, ciFixRounds: 2, fixOwnPrCi: false, reviewOwnPrs: false, maxReviewLines: null, reviewTests: 3, maxTaskCost: null, models: {}, efforts: {}, specialists: {}, webAccess: 'trusted', webSites: [] as string[], memoryPr: false } as const;
  const careful = { settings: { ...STD, review: 'debate', fixRounds: 3, fixPrComments: true, ciFixRounds: 3, localCi: true } } as const;
  const fast = { settings: { ...STD, planApproval: 'skip-low-risk', fixRounds: 1, blockAt: 5, screenshots: false, ciFixRounds: 1 } } as const;
  const ids = (o: Partial<StageInput>) => stagesFor({ ...base, ...o }).map((s) => s.id);

  it('draws each preset with the same steps as the Pipeline tab', () => {
    assert.deepEqual(ids({ workflow: { settings: STD } }), ['request', 'plan', 'approve', 'build', 'review', 'pr', 'ci-fixes', 'merge', 'watch']);
    assert.deepEqual(ids({ workflow: careful }), ['request', 'plan', 'approve', 'build', 'local-ci', 'review', 'challenge', 'pr', 'pr-fixes', 'ci-fixes', 'merge', 'watch']);
    assert.deepEqual(ids({ workflow: fast }), ids({ workflow: { settings: STD } }), 'Fast has the Standard steps');
    assert.deepEqual(stageOrder({ review: 'off', fixPrComments: false, buildTasks: true, ciFixRounds: 0 }), ['request', 'plan', 'approve', 'build', 'pr', 'merge', 'watch']);
    assert.deepEqual(stagesFor({ ...base, workflow: careful }).map((s) => s.title).slice(4, 10), ['Local CI', 'Review', 'Challenge', 'PR', 'Fix PR comments', 'Fix failing CI']);
  });
  it('says how this workflow runs the steps ahead', () => {
    const f = stagesFor({ ...base, state: 'building', workflow: fast });
    assert.equal(f.find((s) => s.id === 'review')!.fact, '1 fix round, P5+ blocks');
    assert.equal(stagesFor({ ...base, state: 'planning', workflow: fast })[2].fact, 'low risk starts alone');
    assert.equal(stagesFor({ ...base, state: 'building', approvedVia: 'workflow', workflow: fast })[2].fact, 'low risk, started alone');
    const c = stagesFor({ ...base, state: 'building', workflow: careful });
    assert.deepEqual(c.slice(4, 10).map(stageLabel), ['your CI, with act', '3 fix rounds, P4+ blocks', 'argues with the review', 'not yet', 'your review comments', 'up to 3 rounds']);
  });
  it('shows the challenger running as its own step', () => {
    const h = [step('challenge', t('10:50'), 'now'), step('review', t('10:45')), step('build', t('10:30'))];
    const s = stagesFor({ ...base, state: 'reviewing', history: h, workflow: careful });
    assert.deepEqual(s.map((x) => x.state), ['done', 'done', 'done', 'done', 'done', 'done', 'now', 'todo', 'todo', 'todo', 'todo', 'todo']);
    assert.equal(s[6].fact, 'argues with the review');
    const reviewing = stagesFor({ ...base, state: 'reviewing', history: [step('review', t('10:50'), 'now')], workflow: careful });
    assert.deepEqual(reviewing.map((x) => x.state).slice(5, 7), ['now', 'todo']);
  });
  it('puts a PR comment round on Fix PR comments, and passes it by when no comments came', () => {
    assert.deepEqual(states({ state: 'fixing', prNumber: 12, workflow: careful }), ['done', 'done', 'done', 'done', 'done', 'done', 'done', 'done', 'now', 'todo', 'todo', 'todo']);
    assert.equal(facts({ state: 'fixing', prNumber: 12, fixRounds: 3, fixGrant: 7, workflow: careful })[8], 'fix 4/7');
    assert.deepEqual(states({ state: 'stuck', resumeState: 'fixing', prNumber: 12, workflow: careful }).slice(7, 10), ['done', 'stuck', 'todo']);
    assert.deepEqual(states({ state: 'fixing', workflow: careful }).slice(5, 9), ['now', 'todo', 'todo', 'todo'], 'before the PR, fixing is the review loop');
    const merged = { state: 'done', prNumber: 12, mergedBy: 'factory', watch: null, workflow: careful } as const;
    assert.deepEqual(states({ ...merged, history: [step('merge', t('11:00')), step('pr', t('10:50'))] }).slice(7, 10), ['done', 'skipped', 'skipped']);
    assert.equal(facts({ ...merged, history: [step('merge', t('11:00')), step('pr', t('10:50'))] })[8], 'no comments');
    assert.deepEqual(states({ ...merged, history: [step('merge', t('11:00')), step('pr-fixes', t('10:55')), step('pr', t('10:50'))] }).slice(7, 9), ['done', 'done']);
  });
  it('shows local CI running as its own step between Build and Review', () => {
    const s = stagesFor({ ...base, state: 'reviewing', history: [step('local-ci', t('10:50'), 'now'), step('build', t('10:30'))], workflow: careful });
    assert.deepEqual(s.map((x) => [x.id, x.state]).slice(3, 6), [['build', 'done'], ['local-ci', 'now'], ['review', 'todo']]);
    assert.equal(s[4].fact, 'running your CI');
  });
  it('puts a CI fix round on Fix failing CI, and passes it by when CI passed', () => {
    const fixing = stagesFor({ ...base, state: 'fixing', prNumber: 12, history: [step('ci-fixes', t('11:00'), 'now'), step('pr', t('10:50'))], workflow: careful });
    assert.deepEqual(fixing.map((x) => x.state).slice(7, 10), ['done', 'skipped', 'now']);
    assert.equal(fixing[9].fact, 'fixing CI');
    const merged = { state: 'done', prNumber: 12, mergedBy: 'factory', watch: null, workflow: careful } as const;
    assert.equal(facts({ ...merged, history: [step('merge', t('11:00')), step('pr', t('10:50'))] })[9], 'CI passed');
    assert.equal(states({ ...merged, history: [step('merge', t('11:00')), step('ci-fixes', t('10:55')), step('pr', t('10:50'))] })[9], 'done');
  });
  it('moves a stuck task on a step the workflow does not have to the next one', () => {
    const off = { settings: { ...STD, review: 'off', fixRounds: 0 } } as const;
    assert.deepEqual(stagesFor({ ...base, state: 'stuck', resumeState: 'reviewing', workflow: off }).map((s) => [s.id, s.state]).slice(4, 5), [['pr', 'stuck']]);
  });
});

describe('timeline groups', () => {
  it('groups neighbouring steps of a stage, keeping time order', () => {
    const g = groupHistory([step('build', t('12:05')), step('build', t('12:01')), step('plan', t('11:50')), step('request', t('11:40'))]);
    assert.deepEqual(g.map((x) => [x.stage, x.title, x.steps.length]), [['build', 'Build', 2], ['plan', 'Plan', 1], ['request', 'Request', 1]]);
    const again = groupHistory([step('review', t('12:30')), step('build', t('12:20')), step('review', t('12:10'))]);
    assert.deepEqual(again.map((x) => x.stage), ['review', 'build', 'review']);
  });
});

const row = (o: Partial<TaskRow>): TaskRow => ({ ...base, id: 1, project: 'p', title: 'T', state: 'new', updatedAt: t('11:00'), createdAt: t('10:00'), elapsedMs: 0, ...o }) as TaskRow;

describe('task outcome', () => {
  it('says how the task ended or where it is', () => {
    assert.equal(taskOutcome(row({ state: 'done', prNumber: 3, mergedBy: 'factory' })), 'Merged by Masna');
    assert.equal(taskOutcome(row({ state: 'done', prNumber: 3, mergedBy: 'person' })), 'Merged by you');
    assert.equal(taskOutcome(row({ state: 'done' })), 'Marked done');
    assert.equal(taskOutcome(row({ state: 'cancelled' })), 'Cancelled');
    assert.equal(taskOutcome(row({ state: 'stuck', stuckReason: 'tests failed' })), 'Stuck: tests failed');
    assert.equal(taskOutcome(row({ state: 'plan_review' })), 'Waiting for approval');
    assert.equal(taskOutcome(row({ state: 'pr_open' })), 'PR open');
    assert.equal(taskOutcome(row({ state: 'building' })), 'Building');
  });
});

describe('a task with planning off', () => {
  it('has no Plan or Approve stage, unless it waited for you', () => {
    const settings = { planMode: 'off', review: 'single', buildTasks: true, fixPrComments: false, ciFixRounds: 0 };
    assert.deepEqual(stageOrder(settings as never), ['request', 'build', 'review', 'pr', 'merge', 'watch']);
    const t = { state: 'plan_review', resumeState: null, fixRounds: 0, fixGrant: 2, prNumber: null, linearKey: null, approvedBy: null, workflow: { settings } };
    const stages = stagesFor(t as never);
    assert.deepEqual(stages.slice(0, 3).map((s) => [s.id, s.state]), [['request', 'done'], ['approve', 'needs'], ['build', 'todo']]);
  });
});
