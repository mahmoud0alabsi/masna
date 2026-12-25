import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ProjectSummary } from '@api/types.ts';
import { activeKey, factoryNav, needsYou, projectNav, readCollapsed, togglesSidebar } from '../lib/nav.ts';

describe('sidebar', () => {
  it('projectNav encodes the id and puts badges only on non-zero counts', () => {
    const items = projectNav('my app', { tasksNeedYou: 1, prsNeedYou: 0 });
    assert.deepEqual(
      items.map((i) => i.key),
      ['workflow', 'tasks', 'prs', 'activity', 'spend', 'ledger', 'settings'],
    );
    assert.deepEqual(items[0], { key: 'workflow', label: 'Workflow', href: '/p/my%20app' });
    assert.deepEqual(items[1], { key: 'tasks', label: 'Tasks', href: '/p/my%20app/tasks', badge: { n: 1, tone: 'needs' } });
    assert.equal(items[2].badge, undefined);
    assert.equal(items[2].href, '/p/my%20app/prs');
    assert.equal(items[3].href, '/p/my%20app/activity');
    assert.equal(items[5].href, '/p/my%20app/ledger');
  });

  it('factoryNav lists the machine-wide pages', () => {
    assert.deepEqual(
      factoryNav().map((i) => [i.key, i.href]),
      [
        ['home', '/'],
        ['queue', '/queue'],
        ['factory', '/settings'],
      ],
    );
  });

  it('activeKey maps every route', () => {
    assert.equal(activeKey({ kind: 'project', project: 'w', tab: 'workflow' }), 'workflow');
    assert.equal(activeKey({ kind: 'project', project: 'w', tab: 'spend' }), 'spend');
    assert.equal(activeKey({ kind: 'pr', project: 'w', pr: 3 }), 'prs');
    assert.equal(activeKey({ kind: 'task', project: 'w', task: 3 }), 'tasks');
    assert.equal(activeKey({ kind: 'newTask', project: 'w' }), 'tasks');
    assert.equal(activeKey({ kind: 'tasks', project: 'w' }), 'tasks');
    assert.equal(activeKey({ kind: 'tasks' }), null);
    assert.equal(activeKey({ kind: 'queue' }), 'queue');
    assert.equal(activeKey({ kind: 'project', project: 'w', tab: 'ledger' }), 'ledger');
    assert.equal(activeKey({ kind: 'ledger' }), null); // the old all-projects ledger is no longer in the sidebar
    assert.equal(activeKey({ kind: 'factory' }), 'factory');
    assert.equal(activeKey({ kind: 'home' }), 'home');
    assert.equal(activeKey(null), null);
  });

  it('readCollapsed is true only for "collapsed"', () => {
    assert.equal(readCollapsed('collapsed'), true);
    for (const v of [null, '', 'open', 'x']) assert.equal(readCollapsed(v), false, String(v));
  });

  it('needsYou counts PRs and plans waiting for approval', () => {
    // signals.needsYou already holds the two plans: 4 = 2 plans + 2 PRs.
    const p = {
      signals: { running: 1, needsYou: 4, brokeMain: 0 },
      now: [
        { kind: 'awaiting_approval', taskId: 1, since: '' },
        { kind: 'building', taskId: 2, since: '' },
        { kind: 'awaiting_approval', taskId: 3, since: '' },
      ],
    } as ProjectSummary;
    assert.deepEqual(needsYou(p), { tasks: 2, prs: 2 });
  });

  it('needsYou does not count a waiting plan twice, and counts stuck tasks as tasks', () => {
    const one = { signals: { running: 0, needsYou: 1, brokeMain: 0 }, now: [{ kind: 'awaiting_approval', taskId: 10, since: '' }] } as ProjectSummary;
    assert.deepEqual(needsYou(one), { tasks: 1, prs: 0 });
    const stuck = { signals: { running: 0, needsYou: 2, brokeMain: 0 }, now: [{ kind: 'stuck', taskId: 4, since: '' }] } as ProjectSummary;
    assert.deepEqual(needsYou(stuck), { tasks: 1, prs: 1 });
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
