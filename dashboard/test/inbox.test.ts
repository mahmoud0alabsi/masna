import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AgentNow, CanvasItem, PrRow, TaskRow } from '@api/types.ts';
import { inboxOf, inboxOpens, inboxOrder, waitingPrs, type InboxSource } from '../lib/inbox.ts';
import { taskGroup } from '../lib/tasks.ts';

const NOW = Date.parse('2026-12-25T16:10:00Z');
const at = (min: number) => new Date(NOW - min * 60_000).toISOString();

const task = (o: Partial<TaskRow>): TaskRow =>
  ({ id: 1, project: 'nest-egg', title: 'A task', state: 'building', prNumber: null, stuckReason: null, planFiles: [], updatedAt: at(5), linearKey: null, ...o }) as TaskRow;
const item = (o: Partial<CanvasItem>): CanvasItem => ({ id: 'x', kind: 'task', stage: 'tasks', signal: 'idle', title: 'A task', subtitle: '', updatedAt: at(5), ...o });
const taskItem = (t: TaskRow, signal: CanvasItem['signal'], subtitle = ''): CanvasItem =>
  item({ id: `task:${t.id}`, kind: 'task', task: t.id, pr: t.prNumber ?? undefined, title: t.title, signal, subtitle, updatedAt: t.updatedAt });
const prItem = (pr: number, signal: CanvasItem['signal'], title = `PR ${pr}`, min = 4): CanvasItem => item({ id: `pr:${pr}`, kind: 'pr', stage: 'gate', pr, title, signal, updatedAt: at(min) });
const prRow = (pr: number, o: { verdict?: string; tier?: string; taskId?: number | null; mergedMin?: number; reasons?: PrRow['reasons']; mergesAlone?: boolean } = {}): PrRow =>
  ({
    decision: { prNumber: pr, verdict: o.verdict ?? 'needs_human', finalTier: o.tier ?? 'high', title: `PR ${pr}` },
    outcome: o.mergedMin !== undefined ? { state: 'merged', mergedAt: at(o.mergedMin) } : { state: 'open' },
    reasons: o.reasons ?? [],
    taskId: o.taskId ?? null,
    ci: null,
    ciLive: false, ciUnlisted: false,
    mergesAlone: o.mergesAlone ?? false,
  }) as unknown as PrRow;
const src = (tasks: TaskRow[], items: CanvasItem[], prs?: PrRow[], agents: AgentNow[] = [], project = 'nest-egg'): InboxSource => ({ project, tasks, view: { items, agents }, ...(prs ? { prs } : {}) });

describe('inbox', () => {
  it('the real case: a task whose pull request waits for you is one row that opens the task', () => {
    const t17 = task({ id: 17, title: 'Add accounts', state: 'pr_open', prNumber: 31 });
    const inbox = inboxOf([src([t17], [taskItem(t17, 'idle', 'pr open'), prItem(31, 'needs_person', 'Add accounts')], [prRow(31, { taskId: 17, reasons: [{ id: 'size', detail: '2218' }] })])], NOW);
    assert.equal(inbox.needs.length, 1);
    const r = inbox.needs[0];
    assert.equal(r.kicker, 'Review and merge');
    assert.equal(r.actor, 'you');
    assert.equal(r.href, '/p/nest-egg/tasks/17');
    assert.equal(r.ref, '#17');
    assert.equal(r.risk, 'high');
    assert.ok(r.reason && /2218/.test(r.reason), r.reason);
    // It is not also listed as something the agents are working on.
    assert.deepEqual(inbox.working, []);
  });

  it('a waiting pull request that no task opened opens its own page', () => {
    const inbox = inboxOf([src([], [prItem(6, 'needs_person', 'add date-fns')], [prRow(6, { tier: 'medium' })])], NOW);
    assert.equal(inbox.needs[0].href, '/p/nest-egg/prs/6');
    assert.equal(inbox.needs[0].ref, 'PR #6');
    assert.equal(inbox.needs[0].title, 'add date-fns');
    assert.equal(inbox.needs[0].risk, 'medium');
  });

  it('plans, tests and stuck tasks each say what is asked, with the reason the list carries', () => {
    const plan = task({ id: 18, title: 'Import CSV', state: 'plan_review', planFiles: ['a', 'b', 'c'], updatedAt: at(12) });
    const tests = task({ id: 20, state: 'test_review', updatedAt: at(30) });
    const stuck = task({ id: 19, title: 'Dark mode', state: 'stuck', stuckReason: 'still failing after 3 fix rounds', updatedAt: at(60) });
    const inbox = inboxOf([src([plan, tests, stuck], [taskItem(stuck, 'needs_person', 'stuck: still failing'), taskItem(tests, 'needs_person'), taskItem(plan, 'needs_person')])], NOW);
    assert.deepEqual(inbox.needs.map((r) => [r.ref, r.kicker, r.actor, r.chip ?? r.reason]), [
      ['#18', 'Approve the plan', 'you', 'Plan touches 3 files'],
      ['#20', 'Check the tests', 'you', undefined],
      ['#19', 'Stuck', 'bad', 'still failing after 3 fix rounds'],
    ]);
    assert.ok(inbox.needs.every((r) => r.href === `/p/nest-egg/tasks/${r.ref.slice(1)}`));
  });

  it('a pull request held by failing CI and an unclear merge say so', () => {
    const inbox = inboxOf([src([], [prItem(8, 'needs_person'), item({ id: 'watch:9', kind: 'watch', stage: 'after_merge', pr: 9, signal: 'needs_person', title: 'Old merge' })], [prRow(8, { verdict: 'blocked' })])], NOW);
    assert.deepEqual(inbox.needs.map((r) => [r.kicker, r.actor]).sort(), [['CI is failing', 'bad'], ['Check main after the merge', 'you']]);
  });

  it('has one row for each thing the engine marked, so the rows match the count', () => {
    const stuck = task({ id: 19, state: 'stuck', prNumber: 40 });
    const plan = task({ id: 18, state: 'plan_review' });
    const items = [taskItem(stuck, 'needs_person'), taskItem(plan, 'needs_person'), prItem(40, 'needs_person'), prItem(41, 'needs_person'), prItem(42, 'running'), prItem(43, 'idle'), item({ id: 'watch:2', kind: 'watch', pr: 2, signal: 'broke_main' })];
    const marked = items.filter((i) => i.signal === 'needs_person').length; // what the engine reports as signals.needsYou
    assert.equal(inboxOf([src([stuck, plan], items)], NOW).needs.length, marked);
  });

  it('works without the list of pull requests: no risk, no reason, same rows', () => {
    const t17 = task({ id: 17, state: 'pr_open', prNumber: 31 });
    const inbox = inboxOf([src([t17], [taskItem(t17, 'idle'), prItem(31, 'needs_person')])], NOW);
    assert.equal(inbox.needs.length, 1);
    assert.equal(inbox.needs[0].href, '/p/nest-egg/tasks/17');
    assert.equal(inbox.needs[0].risk, undefined);
    assert.equal(inbox.needs[0].reason, undefined);
  });

  it('agents are working: running tasks with what the agent is, and pull requests Masna is judging', () => {
    const building = task({ id: 21, title: 'Yearly totals', state: 'building', updatedAt: at(2) });
    const open = task({ id: 22, state: 'pr_open', prNumber: 50, updatedAt: at(9) });
    const agent: AgentNow = { task: 21, num: 21, title: 'Yearly totals', role: 'build', runner: 'claude', startedAt: at(6), steps: [] };
    const inbox = inboxOf([src([building, open], [taskItem(building, 'running'), taskItem(open, 'idle'), prItem(50, 'running'), prItem(51, 'running', 'Loose PR', 1)], [prRow(50, { verdict: 'pending', taskId: 22 }), prRow(51, { verdict: 'pending' })], [agent])], NOW);
    assert.deepEqual(inbox.needs, []);
    assert.deepEqual(inbox.working.map((r) => [r.ref, r.kicker, r.actor, r.reason, r.runningSince]), [
      ['PR #51', 'Waiting for CI', 'masna', undefined, undefined],
      ['#21', 'Building', 'agent', 'Coding agent', at(6)],
      ['#22', 'Waiting for CI', 'masna', 'PR #50', undefined],
    ]);
    assert.equal(inbox.working[0].href, '/p/nest-egg/prs/51');
  });

  it('done: tasks finished in the last 7 days and merged pull requests with no task, never cancelled ones', () => {
    const mine = task({ id: 16, state: 'done', prNumber: 30, mergedBy: 'person', updatedAt: at(40) });
    const rules = task({ id: 5, state: 'done', prNumber: 18, mergedBy: 'factory', updatedAt: at(3 * 1440) });
    const old = task({ id: 3, state: 'done', prNumber: 17, mergedBy: 'factory', updatedAt: at(8 * 1440) });
    const gone = task({ id: 2, state: 'cancelled', updatedAt: at(10) });
    const prs = [prRow(30, { taskId: 16, tier: 'medium', mergedMin: 41 }), prRow(18, { taskId: 5, tier: 'low', mergedMin: 3 * 1440 }), prRow(6, { tier: 'low', mergedMin: 2 * 1440 }), prRow(4, { mergedMin: 9 * 1440 })];
    const inbox = inboxOf([src([mine, rules, old, gone], [], prs)], NOW);
    assert.deepEqual(inbox.done.map((r) => [r.ref, r.kicker, r.actor, r.risk]), [
      ['#16', 'Merged by you', 'ok', 'medium'],
      ['PR #6', 'Merged', 'ok', 'low'],
      ['#5', 'Merged by your rules', 'masna', 'low'],
    ]);
  });

  it('keeps this week’s cancelled tasks in a group of their own, which J and K leave alone', () => {
    const gone = task({ id: 2, title: 'Set up Django', state: 'cancelled', updatedAt: at(10) });
    const older = task({ id: 4, state: 'cancelled', updatedAt: at(2 * 1440) });
    const old = task({ id: 3, state: 'cancelled', updatedAt: at(8 * 1440) });
    const inbox = inboxOf([src([older, old, gone], [])], NOW);
    assert.deepEqual(inbox.cancelled.map((r) => [r.ref, r.kicker, r.actor, r.icon, r.href]), [
      ['#2', 'Cancelled', 'off', 'cancelled', '/p/nest-egg/tasks/2'],
      ['#4', 'Cancelled', 'off', 'cancelled', '/p/nest-egg/tasks/4'],
    ]);
    assert.deepEqual([inbox.needs, inbox.working, inbox.done], [[], [], []]);
    assert.deepEqual(inboxOrder(inbox), []);
    assert.equal(inboxOpens(inbox), null);
  });

  it('several projects share the three groups, newest first, each row naming its project', () => {
    const a = task({ id: 1, project: 'a', state: 'plan_review', updatedAt: at(30) });
    const b = task({ id: 1, project: 'b', state: 'plan_review', updatedAt: at(3) });
    const inbox = inboxOf([src([a], [taskItem(a, 'needs_person')], undefined, [], 'a'), src([b], [taskItem(b, 'needs_person')], undefined, [], 'my app')], NOW);
    assert.deepEqual(inbox.needs.map((r) => [r.project, r.href]), [['my app', '/p/my%20app/tasks/1'], ['a', '/p/a/tasks/1']]);
    assert.equal(new Set(inbox.needs.map((r) => r.key)).size, 2);
  });

  it('nothing anywhere gives three empty groups', () => {
    assert.deepEqual(inboxOf([], NOW), { needs: [], working: [], done: [], cancelled: [] });
    assert.deepEqual(inboxOf([src([], [])], NOW), { needs: [], working: [], done: [], cancelled: [] });
  });
});

describe('pull requests that wait for a person', () => {
  it('are the pull request items the engine marked, and nothing else', () => {
    const items = [prItem(31, 'needs_person'), prItem(32, 'running'), prItem(33, 'idle'), item({ id: 'task:4', kind: 'task', task: 4, pr: 34, signal: 'needs_person' }), item({ id: 'watch:35', kind: 'watch', pr: 35, signal: 'needs_person' })];
    assert.deepEqual([...waitingPrs(items)], [31]);
    assert.deepEqual([...waitingPrs([])], []);
  });
  it('are what moves a task into Needs you on the Tasks page', () => {
    const t = task({ id: 17, state: 'pr_open', prNumber: 31 });
    assert.equal(taskGroup(t, waitingPrs([prItem(31, 'needs_person')])), 'needs');
    assert.equal(taskGroup(t, waitingPrs([prItem(31, 'running')])), 'working');
  });
});

describe('inbox rows as the list draws them', () => {
  const wf = { settings: { review: 'debate', fixPrComments: true, buildTasks: true, localCi: true, ciFixRounds: 3 } } as TaskRow['workflow'];

  it('a review row carries its task and the size of the pull request; the reason stays for the tooltip', () => {
    const t17 = task({ id: 17, state: 'pr_open', prNumber: 31, changes: { files: 25, additions: 2077, deletions: 141 } });
    const inbox = inboxOf([src([t17], [prItem(31, 'needs_person')], [prRow(31, { taskId: 17, reasons: [{ id: 'size', detail: '2218' }] })])], NOW);
    const r = inbox.needs[0];
    assert.deepEqual([r.task, r.size], [17, '25 files']);
    assert.ok(r.reason);
    const one = task({ id: 5, state: 'done', mergedBy: 'factory', prNumber: 18, changes: { files: 1, additions: 3, deletions: 0 } });
    assert.equal(inboxOf([src([one], [])], NOW).done[0].size, '1 file');
  });

  it('a pull request nobody wrote a task for has no task, so the Inbox does not open it in the pane', () => {
    const inbox = inboxOf([src([], [prItem(6, 'needs_person')], [prRow(6)])], NOW);
    assert.equal(inbox.needs[0].task, undefined);
    assert.equal(inboxOpens(inbox), null);
  });

  it('a stuck task says after how many fix rounds, when there were any', () => {
    const none = task({ id: 19, state: 'stuck', stuckReason: 'x', fixRounds: 0 });
    const three = task({ id: 20, state: 'stuck', stuckReason: 'x', fixRounds: 3 });
    const one = task({ id: 21, state: 'stuck', stuckReason: 'x', fixRounds: 1 });
    const inbox = inboxOf([src([none, three, one], [taskItem(none, 'needs_person'), taskItem(three, 'needs_person'), taskItem(one, 'needs_person')])], NOW);
    assert.deepEqual(inbox.needs.map((r) => r.kicker).sort(), ['Stuck', 'Stuck after 1 fix round', 'Stuck after 3 fix rounds']);
  });

  it('a task the agents are on says which step of its workflow it is at, and names the run that can be watched', () => {
    const t = task({ id: 20, state: 'building', resumeState: null, fixRounds: 0, fixGrant: 3, approvedBy: 'me', workflow: wf, liveRun: 77 });
    const r = inboxOf([src([t], [taskItem(t, 'running')])], NOW).working[0];
    // request, plan, approve, build, local CI, review, challenge, PR, fix PR comments, fix failing CI, merge, watch.
    assert.equal(r.chip, 'Step 4 of 12');
    assert.equal(r.liveRun, 77);
    assert.equal(r.task, 20);
  });

  it('opens what the address names, else the first that needs you, then what the agents are on, then the newest done', () => {
    const need = task({ id: 18, state: 'plan_review', updatedAt: at(12) });
    const work = task({ id: 20, state: 'building', updatedAt: at(1) });
    const done = task({ id: 5, state: 'done', mergedBy: 'person', updatedAt: at(100) });
    const all = inboxOf([src([need, work, done], [taskItem(need, 'needs_person'), taskItem(work, 'running')])], NOW);
    assert.deepEqual(inboxOrder(all).map((r) => r.task), [18, 20, 5]);
    assert.equal(inboxOpens(all), 18);
    assert.equal(inboxOpens(all, 5), 5);
    assert.equal(inboxOpens(all, 999), 999, 'an older task the list no longer shows still opens');
    assert.equal(inboxOpens(inboxOf([src([work, done], [taskItem(work, 'running')])], NOW)), 20);
    assert.equal(inboxOpens(inboxOf([src([done], [])], NOW)), 5);
    assert.equal(inboxOpens(inboxOf([src([], [])], NOW)), null);
  });
});

describe('a task whose pull request you approved', () => {
  it('is merging: its own icon, and no step count', () => {
    const src = { project: 'web', tasks: [{ id: 1, num: 1, title: 'T', state: 'pr_open', prNumber: 7, updatedAt: '2026-01-01T00:00:00Z' }], view: { items: [], agents: [] }, prs: [{ decision: { prNumber: 7, verdict: 'needs_human', finalTier: 'low' }, outcome: null, reasons: [], taskId: 1, approved: true }] } as never;
    const row = inboxOf([src], Date.parse('2026-01-02')).working[0];
    assert.deepEqual([row.kicker, row.icon, row.chip], ['Merging…', 'merging', undefined]);
  });
});
