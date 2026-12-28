import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ProjectSummary } from '@api/types.ts';
import type { SetupReport } from '@api/types.ts';
import { activeKey, engineStatus, homeNav, inboxStep, moveSelection, needsYouCount, needsYouTotal, opensNewTask, personName, projectNav, projectSubtitle, readCollapsed, runningTasks, setupNav, stepsLeftText, togglesSidebar, canHideSetup } from '../lib/nav.ts';
import { setupLeft } from '../lib/setup.ts';
import { parseRoute } from '../lib/route.ts';

describe('sidebar', () => {
  it('a project has six pages in order, with addresses that encode its id', () => {
    const items = projectNav('my app', 0);
    assert.deepEqual(
      items.map((i) => [i.key, i.label, i.href]),
      [
        ['inbox', 'Inbox', '/p/my%20app/inbox'],
        ['tasks', 'Tasks', '/p/my%20app/tasks'],
        ['workflow', 'Workflow', '/p/my%20app/workflow'],
        ['rules', 'Rules', '/p/my%20app/rules'],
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
    const now = [{ kind: 'awaiting_approval', taskId: 1, num: 1, since: '' }, { kind: 'building', taskId: 2, num: 2, since: '' }, { kind: 'stuck', taskId: 3, num: 3, since: '' }, { kind: 'planning', taskId: 4, num: 4, since: '' }] as ProjectSummary['now'];
    assert.equal(runningTasks({ now }), 2);
    assert.equal(runningTasks({ now: [] }), 0);
    assert.equal(runningTasks(undefined), 0);
    assert.equal(projectNav('web', 0, 2)[1].note, '2 running');
    assert.equal(projectNav('web', 0, 0)[1].note, undefined);
  });

  it('with no project open: the Inbox of every project, Insights for all of them and this computer\'s settings', () => {
    assert.deepEqual(homeNav(2), [
      { key: 'inbox', label: 'Inbox', href: '/', badge: 2 },
      { key: 'insights', label: 'Insights', href: '/insights' },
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
    // Insights for every project lights the same item, in the sidebar of all projects.
    assert.equal(activeKey(parseRoute('/insights')), 'insights');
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

  it('shows Get started while any setup step is left: the required count, else the optional one', () => {
    const check = (id: string, status: 'ok' | 'warn' | 'fix', project = '-') => ({ id, project, status, line: id });
    const left = (...checks: ReturnType<typeof check>[]) => setupLeft({ ok: !checks.some((c) => c.status === 'fix'), ready: false, checks } satisfies SetupReport);
    assert.equal(setupNav(null), null);
    // Docker and the agents' sign-in are two steps; a project's two failing checks are one.
    const broken = left(check('docker', 'fix'), check('agent-credential', 'fix'), check('github-app', 'ok'), check('project', 'ok'), check('agent-image', 'fix', 'web'), check('policy', 'fix', 'web'), check('linear-key', 'warn', 'web'));
    assert.deepEqual(setupNav(broken), { key: 'getStarted', label: 'Get started', href: '/get-started', steps: 3, stepsKind: 'required' });
    assert.equal(setupNav(left(check('docker', 'fix')))!.steps, 1);
    const optional = left(check('docker', 'ok'), check('project', 'ok'), check('linear-key', 'warn', 'web'));
    assert.deepEqual(setupNav(optional), { key: 'getStarted', label: 'Get started', href: '/get-started', steps: 1, stepsKind: 'optional' });
    // Nothing left: the item is gone.
    assert.equal(setupNav(left(check('docker', 'ok'), check('project', 'ok'))), null);
    // The pages themselves do not hold it: the sidebar puts it first.
    assert.ok([...projectNav('web'), ...homeNav()].every((i) => i.key !== 'getStarted' && i.steps === undefined));
  });

  it('hides Get started only with optional steps left, until a required or a new optional step appears', () => {
    const optional = { required: 0, optional: 2, sig: 'credential project:web' };
    assert.equal(canHideSetup(optional), true);
    assert.equal(canHideSetup({ ...optional, required: 1 }), false);
    assert.equal(canHideSetup({ required: 0, optional: 0, sig: '' }), false);
    assert.equal(canHideSetup(null), false);
    assert.equal(setupNav(optional, optional.sig), null);
    assert.equal(setupNav(optional, 'credential')!.steps, 2);
    assert.equal(setupNav({ ...optional, optional: 3, sig: `${optional.sig} project:api` }, optional.sig)!.stepsKind, 'optional');
    assert.deepEqual(setupNav({ ...optional, required: 1 }, optional.sig), { key: 'getStarted', label: 'Get started', href: '/get-started', steps: 1, stepsKind: 'required' });
  });

  it('says the count in words', () => {
    assert.equal(stepsLeftText({ steps: 1, stepsKind: 'required' }), '1 step left');
    assert.equal(stepsLeftText({ steps: 3, stepsKind: 'required' }), '3 steps left');
    assert.equal(stepsLeftText({ steps: 1, stepsKind: 'optional' }), '1 optional step left');
    assert.equal(stepsLeftText({ steps: 2, stepsKind: 'optional' }), '2 optional steps left');
  });

  it('highlights Get started on its own page', () => {
    assert.equal(activeKey({ kind: 'getStarted' }), 'getStarted');
    const item = setupNav({ required: 1, optional: 0, sig: '' })!;
    assert.equal(activeKey(parseRoute(item.href)), item.key);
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
    assert.equal(needsYouCount(p('web', 4, [{ kind: 'awaiting_approval', taskId: 1, num: 1, since: '' }, { kind: 'awaiting_approval', taskId: 3, num: 3, since: '' }])), 4);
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

describe('single-letter shortcuts', () => {
  it('N opens a new task, in either case, but not with a modifier and never while blocked', () => {
    assert.equal(opensNewTask({ key: 'n' }, false), true);
    assert.equal(opensNewTask({ key: 'N', shiftKey: true }, false), true);
    assert.equal(opensNewTask({ key: 'n' }, true), false, 'typing, or a dialog is open');
    assert.equal(opensNewTask({ key: 'n', ctrlKey: true }, false), false, 'Ctrl+N is the browser\'s new window');
    assert.equal(opensNewTask({ key: 'n', metaKey: true }, false), false);
    assert.equal(opensNewTask({ key: 'n', altKey: true }, false), false);
    assert.equal(opensNewTask({ key: 'm' }, false), false);
  });

  it('J moves down and K up; nothing else moves, and nothing moves while blocked', () => {
    assert.equal(inboxStep({ key: 'j' }, false), 1);
    assert.equal(inboxStep({ key: 'K' }, false), -1);
    assert.equal(inboxStep({ key: 'j' }, true), 0);
    assert.equal(inboxStep({ key: 'k', metaKey: true }, false), 0);
    assert.equal(inboxStep({ key: 'j', ctrlKey: true }, false), 0);
    assert.equal(inboxStep({ key: 'a' }, false), 0, 'A and E are not shortcuts');
    assert.equal(inboxStep({ key: 'e' }, false), 0);
  });

  it('the selection moves one row and stops at the ends; with none it starts at the first or the last', () => {
    const rows = ['a', 'b', 'c'];
    assert.equal(moveSelection(rows, 'a', 1), 'b');
    assert.equal(moveSelection(rows, 'b', -1), 'a');
    assert.equal(moveSelection(rows, 'c', 1), 'c');
    assert.equal(moveSelection(rows, 'a', -1), 'a');
    assert.equal(moveSelection(rows, null, 1), 'a');
    assert.equal(moveSelection(rows, null, -1), 'c');
    assert.equal(moveSelection(rows, 'gone', 1), 'a', 'the open row left the list');
    assert.equal(moveSelection([], null, 1), null);
  });
});

describe('the bottom of the sidebar', () => {
  const cap = { jobs: 8, agents: 2 };
  it('says who works and how much of the room is used', () => {
    assert.deepEqual(engineStatus({ jobs: 0, agents: 1, waiting: 0, failed: 0, capacity: cap }), { tone: 'agent', label: '1 agent working', sub: '1 of 2 agents, 0 of 8 jobs' });
    assert.deepEqual(engineStatus({ jobs: 2, agents: 2, waiting: 3, failed: 0, capacity: cap }), { tone: 'agent', label: '2 agents working', sub: '2 of 2 agents, 2 of 8 jobs' });
    assert.deepEqual(engineStatus({ jobs: 1, agents: 0, waiting: 0, failed: 0, capacity: { jobs: 1, agents: 1 } }), { tone: 'masna', label: '1 job running', sub: '0 of 1 agent, 1 of 1 job' });
  });

  it('is idle with the same line of room, and says what waits', () => {
    assert.deepEqual(engineStatus({ jobs: 0, agents: 0, waiting: 0, failed: 0, capacity: cap }), { tone: 'idle', label: 'Idle', sub: '0 of 2 agents, 0 of 8 jobs' });
    assert.equal(engineStatus({ jobs: 0, agents: 0, waiting: 4, failed: 0, capacity: cap }).label, '4 waiting to start');
  });

  it('what is broken comes first: a failed check of GitHub, then jobs that gave up', () => {
    assert.deepEqual(engineStatus({ jobs: 0, agents: 1, waiting: 0, failed: 2, capacity: cap }), { tone: 'bad', label: '2 jobs gave up', sub: '1 of 2 agents, 0 of 8 jobs' });
    assert.equal(engineStatus({ jobs: 0, agents: 0, waiting: 0, failed: 1, capacity: cap }).label, '1 job gave up');
    assert.deepEqual(engineStatus({ jobs: 0, agents: 1, waiting: 0, failed: 2, capacity: cap }, 'GitHub check failed for web'), { tone: 'bad', label: 'GitHub check failed for web', sub: '1 of 2 agents, 0 of 8 jobs' });
  });

  it('an engine that does not say how much room there is gets no second line', () => {
    assert.equal(engineStatus({ jobs: 0, agents: 0, waiting: 0, failed: 0 }).sub, '');
  });
  it('says so in red when the engine did not answer, whatever GitHub last said', () => {
    assert.deepEqual(engineStatus(null), { tone: 'bad', label: 'Masna is not answering', sub: '' });
    assert.deepEqual(engineStatus(null, 'GitHub check failed for web'), { tone: 'bad', label: 'Masna is not answering', sub: '' });
  });

  it('the person is named by what the session acts as', () => {
    assert.equal(personName('44245032+mahmoud0alabsi@users.noreply.github.com'), 'mahmoud0alabsi');
    assert.equal(personName('octo@users.noreply.github.com'), 'octo');
    assert.equal(personName('sam@example.com'), 'sam');
    assert.equal(personName('Sam'), 'Sam');
    assert.equal(personName('  '), null);
    assert.equal(personName(null), null);
  });

  it('the line under the project says how many others there are, else its repository', () => {
    assert.equal(projectSubtitle(2, 'me/app'), 'and 1 more project');
    assert.equal(projectSubtitle(4, 'me/app'), 'and 3 more projects');
    assert.equal(projectSubtitle(1, 'me/app'), 'me/app');
    assert.equal(projectSubtitle(1), '');
  });
});
