import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ProjectSummary } from '@api/types.ts';
import { activeKey, homeNav, needsYouCount, needsYouTotal, projectNav, readCollapsed, runningTasks, togglesSidebar } from '../lib/nav.ts';
import { parseRoute } from '../lib/route.ts';

describe('sidebar', () => {
  it('a project has five pages in order, with addresses that encode its id', () => {
    const items = projectNav('my app', 0);
    assert.deepEqual(
      items.map((i) => [i.key, i.label, i.href]),
      [
        ['inbox', 'Inbox', '/p/my%20app/inbox'],
        ['tasks', 'Tasks', '/p/my%20app/tasks'],
        ['workflow', 'Workflow', '/p/my%20app/workflow'],
        ['insights', 'Insights', '/p/my%20app/insights'],
        ['settings', 'Settings', '/p/my%20app/settings'],
      ],
    );
    assert.ok(items.every((i) => i.badge === undefined));
  });

  it('only Inbox carries the count of what needs you, and only when something does', () => {
    const items = projectNav('web', 3);
    assert.equal(items[0].badge, 3);
    assert.ok(items.slice(1).every((i) => i.badge === undefined));
    assert.equal(projectNav('web')[0].badge, undefined);
  });

  it('Tasks says how many tasks agents are on, and nothing when none', () => {
    const now = [{ kind: 'awaiting_approval', taskId: 1, since: '' }, { kind: 'building', taskId: 2, since: '' }, { kind: 'stuck', taskId: 3, since: '' }, { kind: 'planning', taskId: 4, since: '' }] as ProjectSummary['now'];
    assert.equal(runningTasks({ now }), 2);
    assert.equal(runningTasks({ now: [] }), 0);
    assert.equal(runningTasks(undefined), 0);
    assert.equal(projectNav('web', 0, 2)[1].note, '2 running');
    assert.equal(projectNav('web', 0, 0)[1].note, undefined);
  });

  it('with no project open: the Inbox of every project and this computer\'s settings', () => {
    assert.deepEqual(homeNav(2), [
      { key: 'inbox', label: 'Inbox', href: '/', badge: 2 },
      { key: 'settings', label: 'Settings', href: '/settings' },
    ]);
    assert.equal(homeNav()[0].badge, undefined);
  });

  it('activeKey maps every route to one of the five items', () => {
    assert.equal(activeKey({ kind: 'home' }), 'inbox');
    assert.equal(activeKey({ kind: 'project', project: 'w', tab: 'inbox' }), 'inbox');
    assert.equal(activeKey({ kind: 'project', project: 'w', tab: 'inbox', old: 'root' }), 'inbox');
    assert.equal(activeKey({ kind: 'project', project: 'w', tab: 'workflow' }), 'workflow');
    assert.equal(activeKey({ kind: 'project', project: 'w', tab: 'tasks' }), 'tasks');
    assert.equal(activeKey({ kind: 'task', project: 'w', task: 3 }), 'tasks');
    assert.equal(activeKey({ kind: 'newTask', project: 'w' }), 'tasks');
    assert.equal(activeKey({ kind: 'tasks', project: 'w' }), 'tasks');
    assert.equal(activeKey({ kind: 'tasks' }), null);
    // Pull requests left the sidebar: the list and a pull request's page sit under Tasks.
    assert.equal(activeKey({ kind: 'pr', project: 'w', pr: 3 }), 'tasks');
    assert.equal(activeKey({ kind: 'project', project: 'w', tab: 'prs' }), 'tasks');
    assert.equal(activeKey({ kind: 'insights', project: 'w' }), 'insights');
    for (const tab of ['spend', 'activity', 'ledger'] as const) assert.equal(activeKey({ kind: 'project', project: 'w', tab }), 'insights', tab);
    // Both settings pages, and the Queue that is a section of one of them.
    assert.equal(activeKey({ kind: 'project', project: 'w', tab: 'settings' }), 'settings');
    assert.equal(activeKey({ kind: 'factory' }), 'settings');
    assert.equal(activeKey({ kind: 'queue' }), 'settings');
    assert.equal(activeKey({ kind: 'ledger' }), null);
    assert.equal(activeKey({ kind: 'login' }), null);
    assert.equal(activeKey(null), null);
  });

  it('every sidebar address parses to a page that highlights its own item', () => {
    for (const item of [...projectNav('my app', 1), ...homeNav(1)]) assert.equal(activeKey(parseRoute(item.href)), item.key, item.href);
  });

  it('readCollapsed is true only for "collapsed"', () => {
    assert.equal(readCollapsed('collapsed'), true);
    for (const v of [null, '', 'open', 'x']) assert.equal(readCollapsed(v), false, String(v));
  });
});

describe('the count of what needs you', () => {
  const p = (id: string, needsYou: number, now: ProjectSummary['now'] = []) => ({ id, signals: { running: 0, needsYou, brokeMain: 0 }, now }) as ProjectSummary;

  it('is the engine\'s count, whatever kind of thing waits', () => {
    // One pull request waits and no plan does: the old rule gave the header 1 and the Tasks filter 0.
    assert.equal(needsYouCount(p('nest-egg', 1)), 1);
    // Two plans and two pull requests are four things, counted once each.
    assert.equal(needsYouCount(p('web', 4, [{ kind: 'awaiting_approval', taskId: 1, since: '' }, { kind: 'awaiting_approval', taskId: 3, since: '' }])), 4);
    assert.equal(needsYouCount(p('web', 0)), 0);
  });

  it('never goes below zero or off the integers, and survives a summary with no signals', () => {
    assert.equal(needsYouCount(p('web', -2)), 0);
    assert.equal(needsYouCount(p('web', 2.9)), 2);
    assert.equal(needsYouCount({} as ProjectSummary), 0);
  });

  it('for one project is that project\'s count; with no project open, every project\'s', () => {
    const all = [p('a', 2), p('b', 0), p('c', 3)];
    assert.equal(needsYouTotal(all, 'a'), 2);
    assert.equal(needsYouTotal(all, 'b'), 0);
    assert.equal(needsYouTotal(all, null), 5);
    assert.equal(needsYouTotal(all), 5);
    assert.equal(needsYouTotal(all, 'gone'), 0);
    assert.equal(needsYouTotal(null, 'a'), 0);
  });

  it('the sidebar badge is that same number', () => {
    const all = [p('a', 2), p('c', 3)];
    assert.equal(projectNav('a', needsYouTotal(all, 'a'))[0].badge, needsYouCount(all[0]));
    assert.equal(homeNav(needsYouTotal(all))[0].badge, 5);
  });
});

describe('sidebar shortcut', () => {
  it('folds on [ alone and on Ctrl+B or Cmd+B', () => {
    assert.equal(togglesSidebar({ key: '[' }, false), true);
    assert.equal(togglesSidebar({ key: 'b', ctrlKey: true }, false), true);
    assert.equal(togglesSidebar({ key: 'b', metaKey: true }, false), true);
    assert.equal(togglesSidebar({ key: 'B', ctrlKey: true }, false), true);
  });

  it('ignores other keys and other modifiers', () => {
    assert.equal(togglesSidebar({ key: 'b' }, false), false);
    assert.equal(togglesSidebar({ key: '[', ctrlKey: true }, false), false);
    assert.equal(togglesSidebar({ key: '[', metaKey: true }, false), false);
    assert.equal(togglesSidebar({ key: '[', altKey: true }, false), false);
    assert.equal(togglesSidebar({ key: 'b', ctrlKey: true, altKey: true }, false), false);
    assert.equal(togglesSidebar({ key: 'b', ctrlKey: true, shiftKey: true }, false), false);
    assert.equal(togglesSidebar({ key: 'k', metaKey: true }, false), false);
  });

  it('stays out of the way while typing', () => {
    assert.equal(togglesSidebar({ key: '[' }, true), false);
    assert.equal(togglesSidebar({ key: 'b', ctrlKey: true }, true), false);
    assert.equal(togglesSidebar({ key: 'b', metaKey: true }, true), false);
  });
});
