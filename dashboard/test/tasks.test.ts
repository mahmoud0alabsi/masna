import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultTaskTab, taskActions, TASK_TABS, whoMayApprove } from '../lib/tasks.ts';

const all = { killOn: true, killOff: true, tiers: true, approve: true, tasks: true, recheck: true, retryJobs: true, config: true };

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
  it('opens the plan tab when the plan waits for approval, else the timeline', () => {
    assert.equal(defaultTaskTab('plan_review'), 'plan');
    assert.equal(defaultTaskTab('done'), 'timeline');
    assert.equal(defaultTaskTab('building'), 'timeline');
    assert.deepEqual(TASK_TABS, ['timeline', 'plan', 'request', 'proof', 'runs']);
  });
});

