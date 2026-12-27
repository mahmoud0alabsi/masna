import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { allInsightsHref, insightsMovedTo, insightsHref, insightsTab, isLoginPage, loginStart, movedTo, parseRoute, safeNext, inboxHref, prHref, prMovedTo, prPageHref, prsHref, taskHref, tasksHref, workflowHref } from '../lib/route.ts';

describe('routes', () => {
  it('parses every page', () => {
    assert.deepEqual(parseRoute('/'), { kind: 'home' });
    assert.deepEqual(parseRoute(''), { kind: 'home' });
    assert.deepEqual(parseRoute('/login'), { kind: 'login' });
    assert.deepEqual(parseRoute('/ledger'), { kind: 'ledger' });
    assert.deepEqual(parseRoute('/tasks'), { kind: 'tasks' });
    assert.deepEqual(parseRoute('/tasks/new'), { kind: 'newTask' });
    // The bare project address and /pipeline are old addresses: they parse, marked as old, and movedTo sends them on.
    assert.deepEqual(parseRoute('/p/web'), { kind: 'project', project: 'web', tab: 'inbox', old: 'root' });
    assert.deepEqual(parseRoute('/p/web/'), { kind: 'project', project: 'web', tab: 'inbox', old: 'root' });
    assert.deepEqual(parseRoute('/p/web/pipeline'), { kind: 'project', project: 'web', tab: 'workflow', old: 'pipeline' });
    for (const tab of ['inbox', 'workflow', 'prs', 'tasks', 'activity', 'settings', 'spend', 'ledger'] as const) assert.deepEqual(parseRoute(`/p/web/${tab}`), { kind: 'project', project: 'web', tab });
    assert.deepEqual(parseRoute('/p/web/insights'), { kind: 'insights', project: 'web' });
    // With no project: Insights for every project.
    assert.deepEqual(parseRoute('/insights'), { kind: 'insights' });
    assert.deepEqual(parseRoute('/insights/'), { kind: 'insights' });
    assert.deepEqual(parseRoute('/insights/web'), { kind: 'notFound' });
    assert.deepEqual(parseRoute('/p/my%20app/insights/'), { kind: 'insights', project: 'my app' });
    assert.deepEqual(parseRoute('/settings'), { kind: 'factory' });
    assert.deepEqual(parseRoute('/queue'), { kind: 'queue' });
    assert.deepEqual(parseRoute('/get-started'), { kind: 'getStarted' });
    assert.deepEqual(parseRoute('/get-started/x'), { kind: 'notFound' });
    assert.deepEqual(parseRoute('/p/web/prs/9'), { kind: 'pr', project: 'web', pr: 9 });
    assert.deepEqual(parseRoute('/p/web/tasks/new'), { kind: 'newTask', project: 'web' });
    assert.deepEqual(parseRoute('/p/my%20app/tasks/7'), { kind: 'task', project: 'my app', task: 7 });
  });

  it('anything else is not found', () => {
    for (const p of ['/p/web/prs/abc', '/p/web/prs/0', '/p/web/prs/9/x', '/p', '/nope', '/p/web/wat', '/p/web/insights/spend', '/p/web/inbox/3', '/p/web/workflow/x', '/p/web/pipeline/x', '/p/%E0%A4%A'])
      assert.deepEqual(parseRoute(p), { kind: 'notFound' }, p);
  });

  it('the app is served at the root unless a build asks for a path, as the website does', async () => {
    const before = process.env.NEXT_PUBLIC_BASE_PATH;
    const load = async (name: string) => (await import(new URL(`../next.config.ts?${name}`, import.meta.url).href)).default;
    try {
      delete process.env.NEXT_PUBLIC_BASE_PATH;
      const root = await load('root');
      assert.equal(root.basePath, undefined);
      assert.equal(root.distDir, undefined);
      process.env.NEXT_PUBLIC_BASE_PATH = '/masna/demo';
      assert.equal((await load('site')).basePath, '/masna/demo');
    } finally {
      if (before === undefined) delete process.env.NEXT_PUBLIC_BASE_PATH;
      else process.env.NEXT_PUBLIC_BASE_PATH = before;
    }
  });
});

describe('insights and the pages that moved into it', () => {
  it('Insights for every project: the plain address, or filtered to one project, with the period', () => {
    assert.equal(allInsightsHref(), '/insights');
    assert.equal(allInsightsHref({ period: 'month' }), '/insights');
    assert.equal(allInsightsHref({ period: 'week' }), '/insights?period=week');
    assert.equal(allInsightsHref({ project: 'my app', period: 'week' }), '/insights?project=my+app&period=week');
  });

  it('a project\'s Insights address that asked for every project goes to the page for all of them', () => {
    assert.equal(insightsMovedTo('?scope=all'), '/insights');
    assert.equal(insightsMovedTo('?scope=all&period=week'), '/insights?period=week');
    // The project's own page: nothing moves, and a stray ?project= is not a reason to.
    for (const s of ['', '?period=week', '?scope=project', '?project=api', '?tab=ledger']) assert.equal(insightsMovedTo(s), null, s);
  });

  it('keeps the open tab in the address, and the first tab needs none', () => {
    assert.equal(insightsHref('web'), '/p/web/insights');
    assert.equal(insightsHref('web', 'spend'), '/p/web/insights');
    assert.equal(insightsHref('my app', 'activity'), '/p/my%20app/insights?tab=activity');
    assert.equal(insightsHref('web', 'ledger'), '/p/web/insights?tab=ledger');
  });

  it('reads the tab from the address and opens Spend for anything else', () => {
    assert.equal(insightsTab('activity'), 'activity');
    assert.equal(insightsTab('ledger'), 'ledger');
    assert.equal(insightsTab('spend'), 'spend');
    for (const v of [null, undefined, '', 'Ledger', 'settings', 'constructor']) assert.equal(insightsTab(v), 'spend', String(v));
  });

  it('sends the old Spend, Activity and Ledger addresses to their tab', () => {
    const at = (p: string, search = '', hash = '') => movedTo(parseRoute(p), search, hash);
    assert.equal(at('/p/web/spend'), '/p/web/insights');
    assert.equal(at('/p/web/activity'), '/p/web/insights?tab=activity');
    assert.equal(at('/p/my%20app/ledger'), '/p/my%20app/insights?tab=ledger');
  });

  it('keeps an old link\'s filters and hash, and lets the address choose the tab', () => {
    const at = (p: string, search = '', hash = '') => movedTo(parseRoute(p), search, hash);
    assert.equal(at('/p/web/activity', '?show=prs&by=you'), '/p/web/insights?tab=activity&show=prs&by=you');
    assert.equal(at('/p/web/ledger', '?task=7', '#ev-h'), '/p/web/insights?tab=ledger&task=7#ev-h');
    assert.equal(at('/p/web/spend', '?tab=ledger&x=1'), '/p/web/insights?x=1');
    assert.equal(at('/p/web/ledger', '?tab=spend'), '/p/web/insights?tab=ledger');
  });

  it('sends the old Queue page to the Queue section of this computer\'s settings', () => {
    assert.equal(movedTo({ kind: 'queue' }), '/settings#queue');
    assert.equal(movedTo({ kind: 'queue' }, '?x=1', '#run-h'), '/settings?x=1#queue');
  });

  it('sends the bare project address to the Inbox, and an old Workflow link to the Workflow page', () => {
    const at = (p: string, search = '', hash = '') => movedTo(parseRoute(p), search, hash);
    assert.equal(at('/p/web'), '/p/web/inbox');
    assert.equal(at('/p/my%20app/'), '/p/my%20app/inbox');
    assert.equal(at('/p/web', '?x=1'), '/p/web/inbox?x=1');
    // The Workflow page lived at the bare address: a link that names a step or the editor still opens it.
    assert.equal(at('/p/web', '?step=gate'), '/p/web/workflow?step=gate');
    assert.equal(at('/p/web', '?step=build&edit=1'), '/p/web/workflow?step=build&edit=1');
    assert.equal(at('/p/web', '', '#gate'), '/p/web/workflow#gate');
    assert.equal(at('/p/web/pipeline'), '/p/web/workflow');
    assert.equal(at('/p/web/pipeline', '?step=review', '#x'), '/p/web/workflow?step=review#x');
  });

  it('builds the addresses of a project\'s pages', () => {
    assert.equal(inboxHref(), '/');
    assert.equal(inboxHref(null), '/');
    assert.equal(inboxHref('my app'), '/p/my%20app/inbox');
    assert.equal(workflowHref('my app'), '/p/my%20app/workflow');
    assert.equal(tasksHref('web'), '/p/web/tasks');
    assert.equal(taskHref('web', 17), '/p/web/tasks/17');
    assert.equal(prsHref('web'), '/p/web/prs');
    for (const href of [inboxHref('my app'), workflowHref('my app'), tasksHref('web'), taskHref('web', 17), prsHref('web')]) assert.equal(movedTo(parseRoute(href)), null, href);
  });

  it('a pull request opens on its task\'s page when a task opened it', () => {
    assert.equal(prHref('web', 31, 17), '/p/web/tasks/17');
    assert.equal(prHref('my app', 31, null), '/p/my%20app/prs/31');
    assert.equal(prHref('web', 31), '/p/web/prs/31');
  });

  it('the pull request page of a task\'s pull request goes to the task, unless its own page was asked for', () => {
    assert.equal(prMovedTo('web', 17), '/p/web/tasks/17');
    assert.equal(prMovedTo('my app', 17, '', '#files'), '/p/my%20app/tasks/17#files');
    assert.equal(prMovedTo('web', 17, '?filter=open'), '/p/web/tasks/17'); // the list's filter means nothing on a task
    assert.equal(prMovedTo('web', null), null);
    assert.equal(prMovedTo('web', undefined, '', '#files'), null);
    assert.equal(prMovedTo('web', 17, '?view=pr'), null);
    assert.equal(prPageHref('web', 31), '/p/web/prs/31?view=pr');
    assert.deepEqual(parseRoute('/p/web/prs/31'), { kind: 'pr', project: 'web', pr: 31 });
  });

  it('leaves every other page where it is', () => {
    for (const p of ['/', '/settings', '/ledger', '/p/web/inbox', '/p/web/workflow', '/p/web/settings', '/p/web/prs', '/p/web/tasks', '/p/web/insights', '/p/web/prs/9', '/nope'])
      assert.equal(movedTo(parseRoute(p), '?tab=ledger', '#x'), null, p);
  });
});

describe('safeNext', () => {
  it('keeps a path inside the app and refuses anything that leaves it', () => {
    assert.equal(safeNext('/p/web/prs/9'), '/p/web/prs/9');
    assert.equal(safeNext('/projects/web/prs/9?x=1'), '/projects/web/prs/9?x=1'); // an old link; the engine redirects it on
    for (const bad of [null, '', '//evil.com', '/\\evil.com', 'https://evil.com', 'p/web', '/p//evil.com', '/api/projects', '/api', '/\t/evil.com', '/\n/evil.com', '/\r/evil.com', '/\napi/tasks', '/ /evil.com', '/p/web\u007f'])
      assert.equal(safeNext(bad), '/', String(bad));
  });

  it('the sign-in page sends someone already signed in on, and opens straight in with no password', () => {
    assert.equal(loginStart(true, { passwordSet: true, authed: true }), 'signedIn');
    assert.equal(loginStart(true, { passwordSet: false, authed: true }), 'signedIn');
    assert.equal(loginStart(true, { passwordSet: false, authed: false }), 'open');
    assert.equal(loginStart(true, { passwordSet: true, authed: false }), 'form');
    assert.equal(loginStart(false, null), 'form');
    // Without a password a refused visitor has nothing to type: the sign-in comes by link.
    assert.equal(loginStart(false, null, 'link'), 'link');
  });

  it('knows the sign-in page before the browser URL is read, so the header never flashes there', () => {
    assert.equal(isLoginPage(null, '/login'), true);
    assert.equal(isLoginPage(null, '/p/_'), false);
    assert.equal(isLoginPage({ kind: 'login' }, '/'), true);
    assert.equal(isLoginPage({ kind: 'home' }, '/login'), false);
  });
});
