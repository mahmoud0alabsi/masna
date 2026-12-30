import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testsSummary } from '../lib/testsFirst.ts';
import { taskActions, taskGroup, whereItIs, workflowChips } from '../lib/tasks.ts';
import { problems, activeSteps, summarySteps, type Settings } from '../lib/workflowEdit.ts';

const base = { buildTasks: true, planApproval: 'always', review: 'single', challenger: null, fixRounds: 2, blockAt: 4, screenshots: false, testFirst: 'off', testApproval: false, guardTests: true, specialistsEveryRound: false, localCi: false, memory: true, fixPrComments: false, ciFixRounds: 0, fixOwnPrCi: false, reviewOwnPrs: false, maxReviewLines: null, reviewTests: 3, models: {}, efforts: {}, specialists: {}, webAccess: 'trusted', webSites: [] as string[], memoryPr: false } as Settings;

test('the summary says whether the tests failed first and are locked', () => {
  assert.equal(testsSummary({ phase: 'locked', red: 'failed' }), 'They failed on the old code, as new tests should. Locked: the agents cannot change them.');
  assert.equal(testsSummary({ phase: 'written', red: 'passed' }), 'They already passed on the old code. Not locked yet.');
  assert.equal(testsSummary({ phase: 'skipped', note: 'no behaviour changes' }), 'None were written: no behaviour changes');
});

test('a task waiting on its tests offers to approve or send them back', () => {
  assert.deepEqual(taskActions({ state: 'test_review' }, { tasks: true, approve: true } as never), ['tests-approve', 'tests-revise', 'cancel']);
  assert.equal(taskGroup({ state: 'test_review', prNumber: null }, new Set()), 'needs');
  assert.deepEqual(whereItIs({ state: 'test_review', prNumber: null, stuckReason: null }, new Set()), { label: 'Your approval', actor: 'you', detail: 'tests' });
});

test('the workflow editor knows the test writer', () => {
  const separate: Settings = { ...base, testFirst: 'separate', testApproval: true };
  assert.ok(activeSteps(separate).includes('tests'));
  assert.ok(!activeSteps({ ...base, testFirst: 'same-agent' }).includes('tests'));
  assert.ok(summarySteps(separate).includes('you approve the tests'));
  assert.ok(problems({ ...base, testApproval: true }).some((p) => p.startsWith('Approving tests')));
  assert.deepEqual(problems(separate), []);
});

test('a task’s own Test first choice shows in the New task steps', () => {
  const stages = [{ id: 'write-tests', title: 'Write tests', actor: 'agent', on: false }, { id: 'build', title: 'Build', actor: 'agent', on: true }] as never;
  assert.deepEqual(workflowChips(stages).map((c) => c.id), ['build']);
  assert.deepEqual(workflowChips(stages, 'hidden').map((c) => c.id), ['write-tests', 'build']);
});
