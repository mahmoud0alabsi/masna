import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { crumbs } from '../lib/crumbs.ts';

const show = (c: ReturnType<typeof crumbs>) => c.map((x) => `${x.label}${x.href ? `→${x.href}` : ''}${x.title ? ` "${x.title}"` : ''}`);

describe('top bar trail', () => {
  it('a PR shows every level, links all but the last, and carries its title', () => {
    assert.deepEqual(show(crumbs({ kind: 'pr', project: 'nest-egg', pr: 6 }, 'nest-egg', 'add date-fns')), [
      'All projects→/',
      'nest-egg→/p/nest-egg/inbox',
      'Pull requests→/p/nest-egg/prs',
      '#6 "add date-fns"',
    ]);
  });
  it('a project page ends at the page, not a link', () => {
    assert.deepEqual(show(crumbs({ kind: 'project', project: 'a b', tab: 'workflow' }, 'a b')), ['All projects→/', 'a b→/p/a%20b/inbox', 'Workflow']);
    assert.deepEqual(show(crumbs({ kind: 'project', project: 'a b', tab: 'inbox' }, 'a b')), ['All projects→/', 'a b→/p/a%20b/inbox', 'Inbox']);
    assert.deepEqual(show(crumbs({ kind: 'project', project: 'p', tab: 'settings' }, 'p')), ['All projects→/', 'p→/p/p/inbox', 'Settings']);
    // An old Spend address is on its way to Insights.
    assert.deepEqual(show(crumbs({ kind: 'project', project: 'a b', tab: 'spend' }, 'a b')), ['All projects→/', 'a b→/p/a%20b/inbox', 'Insights']);
  });
  it('the list of pull requests sits under Tasks', () => {
    assert.deepEqual(show(crumbs({ kind: 'project', project: 'p', tab: 'prs' }, 'p')), ['All projects→/', 'p→/p/p/inbox', 'Tasks→/p/p/tasks', 'Pull requests']);
  });
  it('Insights is one page of a project', () => {
    assert.deepEqual(show(crumbs({ kind: 'insights', project: 'a b' }, 'a b')), ['All projects→/', 'a b→/p/a%20b/inbox', 'Insights']);
  });
  it('a task and a new task sit under Tasks', () => {
    assert.deepEqual(show(crumbs({ kind: 'task', project: 'p', task: 3 }, 'p')), ['All projects→/', 'p→/p/p/inbox', 'Tasks→/p/p/tasks', '#3']);
    assert.deepEqual(show(crumbs({ kind: 'newTask' }, 'p')), ['All projects→/', 'p→/p/p/inbox', 'Tasks→/p/p/tasks', 'New task']);
  });
  it('this computer\'s settings hang off All projects; home is just All projects', () => {
    assert.deepEqual(show(crumbs({ kind: 'queue' }, 'p')), ['All projects→/', 'This computer']);
    assert.deepEqual(show(crumbs({ kind: 'factory' }, null)), ['All projects→/', 'This computer']);
    assert.equal(crumbs({ kind: 'insights', project: 'p' }, 'p')[2].icon, 'insights'); // its own icon, not Spend's
    assert.deepEqual(show(crumbs({ kind: 'home' }, null)), ['All projects']);
  });
});
