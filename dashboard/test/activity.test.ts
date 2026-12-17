import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { activityItems, byDay, filterActivity, type Part } from '../lib/activity.ts';

let seq = 100;
const ev = (type: string, payload: object, ts = '2026-12-13T14:00:00Z') => ({ seq: seq--, ts, project: 'nest-egg', type, payload, hash: '' }) as never;
const text = (parts: Part[]) => parts.map((p) => (typeof p === 'string' ? p : p.b)).join('');
const ME = 'me@x.com';

describe('activityItems', () => {
  it('writes one plain sentence per event, with who did it and where it leads', () => {
    const items = activityItems(
      [
        ev('config.workers_changed', { jobs: 8, agents: 1, by: ME }),
        ev('task.done', { task: 3, pr: 17 }),
        ev('task.review_blocked', { task: 3, blocking: 1 }),
        ev('enforce.tier_on', { tier: 'low', by: 'ann@x.com' }),
      ],
      'nest-egg',
      ME,
    );
    assert.deepEqual(items.map((i) => text(i.parts)), [
      'You set workers to 8 jobs and 1 agent at once',
      'Task #3 is done, merged as PR #17',
      'The review agent found 1 blocking problem in task #3',
      'ann@x.com switched auto-merge on for low risk',
    ]);
    assert.deepEqual(items.map((i) => i.who), ['you', 'factory', 'agent', 'you']);
    assert.deepEqual(items[1].link, { href: '/p/nest-egg/tasks/3', label: 'Task #3' });
    assert.equal(items[1].good, true);
  });

  it('folds a run of gate decisions into one line and hides bookkeeping', () => {
    const items = activityItems(
      [
        ev('gate.decision', { pr: 11, verdict: 'needs_human', final_tier: 'high' }),
        ev('report.posted', { pr: 11 }),
        ev('gate.decision', { pr: 12, verdict: 'needs_human', final_tier: 'high' }),
        ev('gate.decision', { pr: 13, verdict: 'would_auto_merge', final_tier: 'low' }),
        ev('task.building', { task: 1 }),
        ev('gate.decision', { pr: 4, verdict: 'blocked', final_tier: 'low' }, '2026-12-12T10:00:00Z'),
      ],
      'nest-egg',
      ME,
    );
    assert.deepEqual(items.map((i) => text(i.parts)), ['The gate judged 3 pull requests; 2 wait for you: #11 and #12', 'The gate judged PR #4: blocked (low risk)']);
  });

  it('filters by kind and by who', () => {
    const items = activityItems([ev('task.planned', { task: 1, files: 2 }), ev('enforce.kill_on', { by: ME }), ev('enforce.merged', { pr: 2, auto: true })], 'w', ME);
    assert.equal(filterActivity(items, 'tasks', 'anyone').length, 1);
    assert.equal(filterActivity(items, 'everything', 'agents').length, 1);
    assert.equal(filterActivity(items, 'everything', 'you')[0].kind, 'settings');
    assert.equal(filterActivity(items, 'prs', 'factory').length, 1);
  });
});

describe('byDay', () => {
  it('labels today, yesterday and older days', () => {
    const now = Date.parse('2026-12-17T12:00:00');
    const g = byDay([{ ts: '2026-12-17T09:00:00' }, { ts: '2026-12-17T08:00:00' }, { ts: '2026-12-16T09:00:00' }, { ts: '2026-12-13T09:00:00' }], now);
    assert.deepEqual(g.map((x) => [x.label, x.items.length]), [['Today', 2], ['Yesterday', 1], ['Sunday 13 December', 1]]);
  });
});

describe('settings wording', () => {
  it('names changed fields the way the Settings page does', () => {
    const [i] = activityItems([ev('config.changed', { by: ME, fields: ['enforce', 'linear'] })], 'w', ME);
    assert.equal(text(i.parts), 'You changed the auto-merge settings and the Linear settings');
  });
});
