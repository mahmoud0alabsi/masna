import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { taskActions } from '../lib/tasks.ts';

const all = { killOn: true, killOff: true, tiers: true, approve: true, tasks: true, recheck: true };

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
