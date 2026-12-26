import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseRoute } from '../lib/route.ts';
import { crumbs, pageHead } from '../lib/crumbs.ts';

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
  it('Insights is one page of a project, and one page for all of them', () => {
    assert.deepEqual(show(crumbs({ kind: 'insights', project: 'a b' }, 'a b')), ['All projects→/', 'a b→/p/a%20b/inbox', 'Insights']);
    assert.deepEqual(show(crumbs({ kind: 'insights' }, null)), ['All projects→/', 'Insights']);
    assert.equal(crumbs({ kind: 'insights' }, null)[1].icon, 'insights');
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

describe('the header bar', () => {
  const head = (path: string, n = 2) => pageHead(parseRoute(path), n);

  it('names each of a project\'s pages and says in one sentence what it is', () => {
    assert.deepEqual(head('/p/web/inbox'), { title: 'Inbox', sub: 'Everything waiting for you in web' });
    assert.deepEqual(head('/p/web/tasks'), { title: 'Tasks', sub: 'Every request, from the day you asked to the merge' });
    assert.deepEqual(head('/p/web/workflow'), { title: 'Workflow', sub: 'The steps each task takes and the rules that decide what needs you' });
    assert.deepEqual(head('/p/web/insights'), { title: 'Insights', sub: 'What got merged in web, what it cost, and how much of it needed you' });
    // An old Spend address is on its way there and already says the same.
    assert.deepEqual(head('/p/web/spend'), head('/p/web/insights'));
    assert.deepEqual(head('/p/web/settings'), { title: 'Settings', sub: 'This project, its connections, and this computer' });
    assert.equal(head('/p/web/prs')!.title, 'Pull requests');
  });

  it('Insights for every project says how many projects the numbers are across', () => {
    assert.deepEqual(head('/insights', 3), { title: 'Insights', sub: 'What got merged, what it cost, and how much of it needed you, across all 3 projects' });
    assert.equal(head('/insights', 2)!.sub, 'What got merged, what it cost, and how much of it needed you, across both projects');
    // One project: nothing to add up, so nothing is claimed.
    assert.equal(head('/insights', 1)!.sub, 'What got merged, what it cost, and how much of it needed you');
    // Filtered to one project, the page for all of them says so, as that project's own page does.
    assert.deepEqual(pageHead(parseRoute('/insights'), 3, 'web'), head('/p/web/insights'));
  });

  it('a task or a pull request keeps the name of the list it belongs to', () => {
    assert.equal(head('/p/web/tasks/17')!.title, 'Tasks');
    assert.equal(head('/p/web/tasks/17')!.sub, head('/p/web/tasks')!.sub);
    assert.equal(head('/p/web/prs/31')!.title, 'Pull requests');
    assert.equal(head('/p/web/tasks/new')!.title, 'New task');
  });

  it('the old Spend, Activity and Ledger addresses are Insights', () => {
    for (const tab of ['spend', 'activity', 'ledger']) assert.equal(head(`/p/web/${tab}`)!.title, 'Insights');
  });

  it('the Inbox of every project says how many projects it covers', () => {
    assert.equal(head('/', 1)!.sub, 'Everything waiting for you');
    assert.equal(head('/', 2)!.sub, 'Everything waiting for you, across both projects');
    assert.equal(head('/', 5)!.sub, 'Everything waiting for you, across all 5 projects');
    assert.equal(head('/', 0)!.title, 'Inbox');
  });

  it('this computer\'s settings, the old Queue address and an unknown page', () => {
    assert.equal(head('/settings')!.title, 'Settings');
    assert.equal(head('/queue')!.title, 'Settings');
    assert.deepEqual(head('/nope/at/all/x/y'), { title: 'Not found', sub: '' });
    assert.equal(pageHead(null), null);
    assert.deepEqual(head('/get-started'), { title: 'Get started', sub: 'What is left before Masna can run a task' });
    assert.deepEqual(show(crumbs({ kind: 'getStarted' }, null)), ['All projects→/', 'Get started']);
  });
});
