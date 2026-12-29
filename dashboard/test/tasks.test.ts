import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PipelineStage, PipelineStageId } from '@api/types.ts';
import type { TaskRow } from '@api/types.ts';
import { defaultTaskTab, doneSummary, inTaskView, matchesFilter, matchesSearch, stepProgress, taskViewCount, taskViewFrom, TASK_GROUPS, taskActions, taskGroup, whereItIs, withinWeek, TASK_TABS, taskTabFrom, taskTabs, whoMayApprove, workflowChips } from '../lib/tasks.ts';
import { ACTION_BUSY, actionMark, whereItIs as where } from '../lib/tasks.ts';

const all = { killOn: true, killOff: true, tiers: true, approve: true, merge: true, tasks: true, recheck: true, retryJobs: true, config: true };

describe('task actions', () => {
  it('offers approve and revise only in plan review, and only when allowed', () => {
    assert.deepEqual(taskActions({ state: 'plan_review' }, all), ['approve', 'revise', 'cancel']);
    assert.deepEqual(taskActions({ state: 'plan_review' }, { ...all, approve: false }), ['cancel']);
  });
  it('offers retry only when stuck, and nothing once finished', () => {
    assert.deepEqual(taskActions({ state: 'stuck' }, all), ['retry', 'accept', 'cancel']);
    assert.deepEqual(taskActions({ state: 'building' }, all), ['pause', 'cancel']);
    assert.deepEqual(taskActions({ state: 'building', held: { reason: 'paused' } }, all), ['resume', 'cancel']);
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
    assert.equal(defaultTaskTab('pr_open', 'ci_failing'), 'review', 'failing CI is said on Review');
    assert.equal(defaultTaskTab('stuck'), 'review', 'a stuck task says why on Review');
    assert.deepEqual(TASK_TABS, ['now', 'review', 'changes', 'proof', 'timeline', 'plan']);
  });
  it('opens on Now while an agent or a check runs, unless something waits for you', () => {
    assert.equal(defaultTaskTab('building', null, true), 'now');
    assert.equal(defaultTaskTab('pr_open', 'needs_you', true), 'now', 'an agent is still fixing the open pull request');
    assert.equal(defaultTaskTab('plan_review', null, true), 'plan');
    assert.equal(defaultTaskTab('stuck', null, true), 'review');
    assert.equal(defaultTaskTab('done', null, true), 'timeline');
    assert.deepEqual(taskTabs({ now: true, review: false, changes: false }), ['now', 'timeline', 'plan']);
    assert.equal(taskTabFrom('now'), 'now');
    assert.equal(taskTabFrom('#live'), 'now');
  });
  it('sends old tab names and anchors to the tab that holds them now', () => {
    assert.equal(taskTabFrom('proof'), 'proof');
    assert.equal(taskTabFrom('#tests'), 'proof', 'the test run moved to Proof');
    assert.equal(taskTabFrom('#gate'), 'review', 'how the gate decided is folded under the Review tab');
    assert.equal(taskTabFrom('#checklist'), 'proof');
    assert.equal(taskTabFrom('#pull-request'), 'timeline');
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
    assert.deepEqual(taskTabs({ review: true, changes: true, proof: true }), ['review', 'changes', 'proof', 'timeline', 'plan'], 'Proof comes after Changes');
    assert.deepEqual(taskTabs({ now: true, review: true, changes: false, proof: true }), ['now', 'review', 'proof', 'timeline', 'plan']);
  });
});


describe('the tasks table', () => {
  const NOW = Date.parse('2026-12-13T12:00:00Z');
  const fresh = '2026-12-13T11:00:00Z';
  const old = new Date(NOW - 8 * 86_400_000).toISOString();
  const row = (o: Partial<TaskRow>) => ({ id: 4, project: 'p', title: 'Dark mode', linearKey: null, state: 'building', prNumber: null, updatedAt: fresh, stuckReason: null, ...o }) as TaskRow;
  const none = new Set<number>();

  it('a task needs you for its plan, its tests, when stuck, and when its pull request waits for a person', () => {
    assert.equal(taskGroup(row({ state: 'plan_review' }), none), 'needs');
    assert.equal(taskGroup(row({ state: 'test_review' }), none), 'needs');
    assert.equal(taskGroup(row({ state: 'stuck' }), none), 'needs');
    // The case the old filter missed: the header counted this pull request, the Tasks filter did not.
    assert.equal(taskGroup(row({ state: 'pr_open', prNumber: 31 }), new Set([31])), 'needs');
    assert.equal(taskGroup(row({ state: 'pr_open', prNumber: 31 }), new Set([30])), 'working');
    assert.equal(taskGroup(row({ state: 'pr_open', prNumber: 31 }), none), 'working');
  });
  it('everything on its way is working; finished tasks keep their group whatever the pull request says', () => {
    for (const s of ['new', 'planning', 'approved', 'building', 'reviewing', 'fixing'] as const) assert.equal(taskGroup(row({ state: s }), none), 'working', s);
    assert.equal(taskGroup(row({ state: 'done', prNumber: 31 }), new Set([31])), 'done');
    assert.equal(taskGroup(row({ state: 'cancelled', prNumber: 31 }), new Set([31])), 'cancelled');
    assert.deepEqual(TASK_GROUPS, ['needs', 'working', 'done', 'cancelled']);
  });
  it('the filters follow the groups', () => {
    const waiting = new Set([31]);
    assert.equal(matchesFilter(row({ state: 'pr_open', prNumber: 31 }), 'needs', NOW, waiting), true);
    assert.equal(matchesFilter(row({ state: 'pr_open', prNumber: 31 }), 'running', NOW, waiting), false);
    assert.equal(matchesFilter(row({ state: 'pr_open', prNumber: 31 }), 'running', NOW), true);
    assert.equal(matchesFilter(row({ state: 'plan_review' }), 'needs', NOW), true);
    assert.equal(matchesFilter(row({ state: 'building' }), 'needs', NOW), false);
    assert.equal(matchesFilter(row({ state: 'stuck' }), 'stuck', NOW), true);
    assert.equal(matchesFilter(row({ state: 'stuck' }), 'needs', NOW), true);
    assert.equal(matchesFilter(row({ state: 'done' }), 'done', NOW), true);
    assert.equal(matchesFilter(row({ state: 'cancelled' }), 'cancelled', NOW), true);
  });
  it('by default hides finished tasks older than 7 days, and all shows everything', () => {
    assert.equal(matchesFilter(row({ state: 'done', updatedAt: old }), 'default', NOW), false);
    assert.equal(matchesFilter(row({ state: 'cancelled', updatedAt: old }), 'default', NOW), false);
    assert.equal(matchesFilter(row({ state: 'done' }), 'default', NOW), true);
    assert.equal(matchesFilter(row({ state: 'stuck', updatedAt: old }), 'default', NOW), true);
    assert.equal(matchesFilter(row({ state: 'done', updatedAt: old }), 'all', NOW), true);
    assert.equal(withinWeek(old, NOW), false);
    assert.equal(withinWeek(fresh, NOW), true);
  });
  it('search matches the number, the title, the outside key and the pull request', () => {
    const t = row({ id: 17, title: 'Add accounts', linearKey: 'PER-16', prNumber: 31 });
    for (const q of ['', '  ', '17', '#17', 'ACCOUNTS', 'per-16', '31', 'pr 31']) assert.equal(matchesSearch(t, q), true, q);
    for (const q of ['budget', '99']) assert.equal(matchesSearch(t, q), false, q);
  });
  it('says where a task is, in the colour of whoever acts', () => {
    const w = (o: Partial<TaskRow>, waiting = none, pr?: Parameters<typeof whereItIs>[2]) => whereItIs(row(o), waiting, pr);
    assert.deepEqual(w({ state: 'plan_review' }), { label: 'Your approval', actor: 'you', detail: 'plan' });
    assert.deepEqual(w({ state: 'stuck', stuckReason: 'tests fail' }), { label: 'Stuck', actor: 'bad', detail: 'tests fail' });
    assert.deepEqual(w({ state: 'building' }), { label: 'Building', actor: 'agent', detail: '' });
    assert.deepEqual(w({ state: 'pr_open', prNumber: 31 }, new Set([31])), { label: 'Your review', actor: 'you', detail: 'PR #31' });
    assert.deepEqual(w({ state: 'pr_open', prNumber: 31 }, new Set([31]), { decision: { verdict: 'blocked' } }), { label: 'CI is failing', actor: 'bad', detail: 'PR #31' });
    assert.deepEqual(w({ state: 'pr_open', prNumber: 31 }, none, { decision: { verdict: 'would_auto_merge' }, mergesAlone: true }), { label: 'Merging by your rules', actor: 'masna', detail: 'PR #31' });
    assert.deepEqual(w({ state: 'pr_open', prNumber: 31 }, none, { decision: { verdict: 'pending' } }), { label: 'Waiting for CI', actor: 'masna', detail: 'PR #31' });
    assert.deepEqual(w({ state: 'pr_open', prNumber: 31 }), { label: 'Pull request open', actor: 'masna', detail: 'PR #31' });
    assert.deepEqual(w({ state: 'done', prNumber: 5, mergedBy: 'factory' }), { label: 'Merged by your rules', actor: 'masna', detail: 'PR #5' });
    assert.deepEqual(w({ state: 'done', prNumber: 5, mergedBy: 'person' }), { label: 'Merged by you', actor: 'ok', detail: 'PR #5' });
    assert.deepEqual(w({ state: 'done' }), { label: 'Marked done', actor: 'ok', detail: '' });
    assert.deepEqual(w({ state: 'cancelled' }), { label: 'Cancelled', actor: 'off', detail: '' });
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

describe('the Tasks table: Open, Done, All', () => {
  const NOW2 = Date.parse('2026-12-25T16:10:00Z');
  const recent = new Date(NOW2 - 3600_000).toISOString();
  const old = new Date(NOW2 - 9 * 86_400_000).toISOString();
  const row = (o: Partial<TaskRow>) => ({ id: 4, project: 'p', title: 'T', state: 'building', prNumber: null, updatedAt: recent, resumeState: null, fixRounds: 0, fixGrant: 3, linearKey: null, approvedBy: null, ...o }) as TaskRow;

  it('the finer filters old links name land in the view that holds their tasks', () => {
    assert.deepEqual(['', null, 'needs', 'running', 'stuck', 'nonsense'].map(taskViewFrom), ['open', 'open', 'open', 'open', 'open', 'open']);
    assert.deepEqual(['done', 'cancelled', 'all'].map(taskViewFrom), ['done', 'done', 'all']);
  });

  it('Open lists what is on its way and what finished this week; Done lists everything finished or cancelled', () => {
    const waiting = new Set([31]);
    assert.equal(inTaskView(row({ state: 'stuck', updatedAt: old }), 'open', NOW2), true);
    assert.equal(inTaskView(row({ state: 'pr_open', prNumber: 31 }), 'open', NOW2, waiting), true);
    assert.equal(inTaskView(row({ state: 'done' }), 'open', NOW2), true);
    assert.equal(inTaskView(row({ state: 'done', updatedAt: old }), 'open', NOW2), false);
    assert.equal(inTaskView(row({ state: 'cancelled', updatedAt: old }), 'open', NOW2), false);
    assert.equal(inTaskView(row({ state: 'done', updatedAt: old }), 'done', NOW2), true);
    assert.equal(inTaskView(row({ state: 'cancelled', updatedAt: old }), 'done', NOW2), true);
    assert.equal(inTaskView(row({ state: 'building' }), 'done', NOW2), false);
    assert.equal(inTaskView(row({ state: 'cancelled', updatedAt: old }), 'all', NOW2), true);
  });

  it('the pills count open tasks and done tasks; a cancelled one is neither', () => {
    const tasks = [row({ state: 'building' }), row({ state: 'stuck' }), row({ state: 'plan_review' }), row({ state: 'done' }), row({ state: 'done', updatedAt: old }), row({ state: 'cancelled' })];
    assert.equal(taskViewCount(tasks, 'open'), 3);
    assert.equal(taskViewCount(tasks, 'done'), 2);
  });

  it('a task on its way says which step it is on; a finished one does not', () => {
    // No workflow recorded: request, plan, approve, build, review, PR, merge, watch.
    assert.deepEqual(stepProgress(row({ state: 'building' })), { n: 4, of: 8, title: 'Build' });
    assert.deepEqual(stepProgress(row({ state: 'plan_review' })), { n: 3, of: 8, title: 'Approve' });
    assert.deepEqual(stepProgress(row({ state: 'stuck', resumeState: 'reviewing' })), { n: 5, of: 8, title: 'Review' });
    assert.equal(stepProgress(row({ state: 'done' })), null);
    assert.equal(stepProgress(row({ state: 'cancelled' })), null);
  });

  it('the summary averages agent time and cost over the done tasks that recorded them', () => {
    const tasks = [
      row({ state: 'done', agentMs: 20 * 60_000, costUsd: 0.5 }),
      row({ state: 'done', agentMs: 26 * 60_000, costUsd: 0.62 }),
      row({ state: 'done' }),
      row({ state: 'building', agentMs: 99 * 60_000, costUsd: 9 }),
    ];
    assert.equal(doneSummary(tasks), '3 done tasks took 23m of agent time and $0.56 on average');
    assert.equal(doneSummary([row({ state: 'done', costUsd: 0.5 })]), '1 done task took $0.50 on average');
    assert.equal(doneSummary([row({ state: 'done' })]), '1 done task');
    assert.equal(doneSummary([row({ state: 'building' })]), null);
  });
});

describe("a task's own Plan choice in New task", () => {
  const st = (id: string, on: boolean) => ({ id, title: id, on, actor: 'agent' }) as unknown as Parameters<typeof workflowChips>[0][number];
  const stages = [st('plan', true), st('approve', true), st('build', true)];
  const ids = (mode: string, list = stages) => workflowChips(list, '', mode).map((c) => c.id);

  it('adds or drops planning and approval', () => {
    assert.deepEqual(ids(''), ['plan', 'approve', 'build']);
    assert.deepEqual(ids('task'), ['plan', 'build']);
    assert.deepEqual(ids('off'), ['build']);
    assert.deepEqual(ids('write', [st('plan', false), st('approve', false), st('build', true)]), ['plan', 'approve', 'build']);
  });
});

describe('a pressed action button', () => {
  const t = { state: 'plan_review', updatedAt: '2026-01-01', planHash: 'h' } as never;
  it('stays busy until the task it was pressed on changes', () => {
    assert.equal(actionMark(t), actionMark(t));
    assert.notEqual(actionMark(t), actionMark({ ...(t as object), state: 'approved' } as never));
    assert.notEqual(actionMark(t), actionMark({ ...(t as object), updatedAt: '2026-01-02' } as never));
    assert.notEqual(actionMark(t), actionMark({ ...(t as object), held: { reason: 'paused' } } as never));
  });
  it('says what it is doing', () => {
    assert.equal(ACTION_BUSY.approve, 'Approving plan…');
    assert.equal(ACTION_BUSY.retry, 'Retrying…');
  });
});

describe('a task whose pull request you approved', () => {
  it('says it is merging', () => {
    const t = { state: 'pr_open', prNumber: 7 } as never;
    assert.deepEqual(where(t, new Set(), { decision: { verdict: 'needs_human' }, approved: true }), { label: 'Merging…', actor: 'masna', detail: 'PR #7' });
  });
});
