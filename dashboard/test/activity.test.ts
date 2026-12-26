import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { byDay, historyItems, taskOfPr, whoOf } from '../lib/activity.ts';

let seq = 100;
const ev = (type: string, payload: object, ts = '2026-12-13T14:00:00Z', project = 'nest-egg') => ({ seq: seq--, ts, project, type, payload, hash: '' }) as never;
const ME = 'me@x.com';

describe('historyItems', () => {
  it('writes one plain line per event, with who did it and where it leads', () => {
    const items = historyItems(
      [
        ev('config.workers_changed', { jobs: 8, agents: 1, by: ME }),
        ev('task.done', { task: 3, pr: 17, by: 'github' }),
        ev('task.review_blocked', { task: 3, blocking: 1 }),
        ev('enforce.tier_on', { tier: 'low', by: 'ann' }),
      ],
      ME,
    );
    assert.deepEqual(items.map((i) => `${i.name}: ${i.text}`), [
      'You: Set the limits to 8 jobs and 1 agent at once',
      'Masna: The task is done: PR #17 merged',
      'Review agent: Found 1 blocking problem',
      'ann: Switched auto-merge on for low risk',
    ]);
    assert.deepEqual(items.map((i) => i.who), ['you', 'masna', 'agent', 'you']);
    assert.deepEqual(items[1].ref, { href: '/p/nest-egg/tasks/3', label: '#3' });
    assert.equal(items[1].good, true);
    // A settings change belongs to no task.
    assert.equal(items[0].ref, null);
  });

  it('leads a pull request line to the task that opened it, else to the pull request', () => {
    const events = [
      ev('gate.decision', { pr: 31, verdict: 'needs_human', final_tier: 'high' }),
      ev('task.pr_opened', { task: 17, pr: 31 }),
      ev('enforce.approved', { pr: 9, by: ME }),
      ev('pr.outcome', { prNumber: 5, state: 'merged' }),
    ];
    assert.deepEqual([...taskOfPr(events)], [['nest-egg#31', 17]]);
    const items = historyItems(events, ME, new Map([['nest-egg#9', 4]]));
    assert.deepEqual(items.map((i) => i.ref), [
      { href: '/p/nest-egg/tasks/17', label: '#17' },
      { href: '/p/nest-egg/tasks/17', label: '#17' },
      { href: '/p/nest-egg/tasks/4', label: '#4' },
      { href: '/p/nest-egg/prs/5', label: 'PR #5' },
    ]);
    assert.equal(items[0].text, 'The gate judged PR #31: needs you, high risk');
  });

  it('folds a run of gate decisions into one line and hides bookkeeping', () => {
    const items = historyItems(
      [
        ev('gate.decision', { pr: 11, verdict: 'needs_human', final_tier: 'high' }),
        ev('report.posted', { pr: 11 }),
        ev('gate.decision', { pr: 12, verdict: 'needs_human', final_tier: 'high' }),
        ev('gate.decision', { pr: 13, verdict: 'would_auto_merge', final_tier: 'low' }),
        ev('task.building', { task: 1 }),
        ev('gate.decision', { pr: 4, verdict: 'blocked', final_tier: 'low' }, '2026-12-12T10:00:00Z'),
      ],
      ME,
    );
    assert.deepEqual(items.map((i) => i.text), ['The gate judged 3 pull requests; 2 wait for you: #11 and #12', 'The gate judged PR #4: blocked, low risk']);
  });

  it('keeps one pull request judged twice in a row as its own line, and never mixes projects', () => {
    const twice = historyItems([ev('gate.decision', { pr: 7, verdict: 'would_auto_merge', final_tier: 'low' }), ev('gate.decision', { pr: 7, verdict: 'pending', final_tier: 'low' })], ME);
    assert.deepEqual(twice.map((i) => i.text), ['The gate judged PR #7: can merge, low risk']);
    const two = historyItems([ev('gate.decision', { pr: 1, verdict: 'pending' }, undefined, 'a'), ev('gate.decision', { pr: 1, verdict: 'pending' }, undefined, 'b')], ME);
    assert.deepEqual(two.map((i) => i.project), ['a', 'b']);
  });

  it('never shows an internal event name', () => {
    const items = historyItems([ev('task.local_ci', { task: 2, jobs: [] }), ev('task.debated', { task: 2 }), ev('task.who_knows', { task: 2 }), ev('odd.thing_here', {})], ME);
    for (const i of items) assert.ok(!/[a-z][._][a-z]|local ci|who knows|thing here/.test(i.text), i.text);
    assert.equal(whoOf(ev('task.built', { task: 1 })), 'agent');
  });
});

describe('byDay', () => {
  it('labels today, yesterday and older days', () => {
    const now = Date.parse('2026-12-17T12:00:00');
    const g = byDay([{ ts: '2026-12-17T09:00:00' }, { ts: '2026-12-17T08:00:00' }, { ts: '2026-12-16T09:00:00' }, { ts: '2026-12-13T09:00:00' }], now);
    assert.deepEqual(g.map((x) => [x.label, x.items.length]), [['Today', 2], ['Yesterday', 1], ['Sunday 13 December', 1]]);
  });
});
