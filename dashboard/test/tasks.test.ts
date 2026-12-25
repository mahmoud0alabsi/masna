import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PipelineStage, PipelineStageId } from '@api/types.ts';
import { defaultTaskTab, nextStep, taskActions, TASK_TABS, taskTabFrom, taskTabs, whoMayApprove, workflowChips } from '../lib/tasks.ts';

const all = { killOn: true, killOff: true, tiers: true, approve: true, merge: true, tasks: true, recheck: true, retryJobs: true, config: true };

describe('task actions', () => {
  it('offers approve and revise only in plan review, and only when allowed', () => {
    assert.deepEqual(taskActions({ state: 'plan_review' }, all), ['approve', 'revise', 'cancel']);
    assert.deepEqual(taskActions({ state: 'plan_review' }, { ...all, approve: false }), ['cancel']);
  });
  it('offers retry only when stuck, and nothing once finished', () => {
    assert.deepEqual(taskActions({ state: 'stuck' }, all), ['retry', 'cancel']);
    assert.deepEqual(taskActions({ state: 'building' }, all), ['cancel']);
    assert.deepEqual(taskActions({ state: 'done' }, all), []);
    assert.deepEqual(taskActions({ state: 'cancelled' }, all), []);
  });
  it('offers nothing to a session that may not act on tasks', () => {
    assert.deepEqual(taskActions({ state: 'stuck' }, { ...all, tasks: false }), []);
  });
});

describe('approval and plan', () => {
  it('says who may approve, for every viewer', () => {
    assert.equal(whoMayApprove(null), 'Anyone may approve: no approval rule in the policy matches these files.');
    assert.equal(whoMayApprove(['a@x.com', 'b@x.com']), 'Needs approval from: a@x.com, b@x.com.');
    assert.equal(whoMayApprove({ error: 'bad yaml: {"x":1}' }), 'Could not read the policy, so nobody can approve yet: bad yaml');
  });
  it('opens the plan when it waits for approval, Review when the tests or the PR wait for you, else the timeline', () => {
    assert.equal(defaultTaskTab('plan_review'), 'plan');
    assert.equal(defaultTaskTab('test_review'), 'review');
    assert.equal(defaultTaskTab('pr_open', 'needs_you'), 'review');
    assert.equal(defaultTaskTab('pr_open', 'auto_merging'), 'timeline');
    assert.equal(defaultTaskTab('pr_open'), 'timeline');
    assert.equal(defaultTaskTab('done', 'needs_you'), 'timeline');
    assert.equal(defaultTaskTab('building'), 'timeline');
    assert.deepEqual(TASK_TABS, ['review', 'changes', 'timeline', 'plan']);
  });
  it('sends old tab names and anchors to the tab that holds them now', () => {
    assert.equal(taskTabFrom('proof'), 'review');
    assert.equal(taskTabFrom('#findings'), 'review');
    assert.equal(taskTabFrom('runs'), 'timeline');
    assert.equal(taskTabFrom('#request'), 'plan');
    assert.equal(taskTabFrom('#plan'), 'plan');
    assert.equal(taskTabFrom('Changes'), 'changes');
    assert.equal(taskTabFrom('nope'), null);
    assert.equal(taskTabFrom(''), null);
  });
  it('leaves out Review and Changes until there is something on them', () => {
    assert.deepEqual(taskTabs({ review: false, changes: false }), ['timeline', 'plan']);
    assert.deepEqual(taskTabs({ review: true, changes: false }), ['review', 'timeline', 'plan']);
    assert.deepEqual(taskTabs({ review: true, changes: true }), ['review', 'changes', 'timeline', 'plan']);
  });
});


describe('nextStep', () => {
  const t = (state: string, prNumber: number | null = null) => ({ id: 4, project: 'my app', state, prNumber }) as Parameters<typeof nextStep>[0];
  it('asks you to review a plan that waits for you', () => {
    assert.deepEqual(nextStep(t('plan_review')), { label: 'Review plan', href: '/p/my%20app/tasks/4?tab=plan', tone: 'needs' });
  });
  it('explains a stuck task, follows a running one, links a merged one to its PR', () => {
    assert.deepEqual(nextStep(t('stuck')), { label: 'See why', href: '/p/my%20app/tasks/4', tone: 'stuck' });
    for (const s of ['new', 'planning', 'approved', 'building', 'reviewing', 'fixing', 'pr_open'])
      assert.deepEqual(nextStep(t(s)), { label: 'Watch', href: '/p/my%20app/tasks/4', tone: 'plain' }, s);
    assert.deepEqual(nextStep(t('done', 17)), { label: 'PR #17', href: '/p/my%20app/prs/17', tone: 'link' });
    assert.equal(nextStep(t('done')), null);
    assert.equal(nextStep(t('cancelled')), null);
  });
});

describe('workflowChips', () => {
  const st = (id: PipelineStageId, actor: PipelineStage['actor'], on = true) => ({ id, title: id[0].toUpperCase() + id.slice(1), actor, on }) as PipelineStage;
  it('lists the steps a new task will run, without the request and the watch', () => {
    const chips = workflowChips([st('request', 'you'), st('plan', 'agent'), st('approve', 'you'), st('build', 'agent'), st('review', 'agent', false), st('pr', 'factory'), st('gate', 'factory'), st('merge', 'factory'), st('watch', 'factory')]);
    assert.deepEqual(chips.map((c) => c.label), ['Plan', 'You approve', 'Build', 'Pr', 'Gate', 'Merge']);
    assert.equal(chips[1].actor, 'you');
  });
});
