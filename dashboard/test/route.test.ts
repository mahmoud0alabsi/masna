import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { insightsHref, insightsTab, isLoginPage, loginStart, movedTo, parseRoute, safeNext } from '../lib/route.ts';

describe('routes', () => {
  it('parses every page', () => {
    assert.deepEqual(parseRoute('/'), { kind: 'home' });
    assert.deepEqual(parseRoute(''), { kind: 'home' });
    assert.deepEqual(parseRoute('/login'), { kind: 'login' });
    assert.deepEqual(parseRoute('/ledger'), { kind: 'ledger' });
    assert.deepEqual(parseRoute('/tasks'), { kind: 'tasks' });
    assert.deepEqual(parseRoute('/tasks/new'), { kind: 'newTask' });
    assert.deepEqual(parseRoute('/p/web'), { kind: 'project', project: 'web', tab: 'workflow' });
    assert.deepEqual(parseRoute('/p/web/'), { kind: 'project', project: 'web', tab: 'workflow' });
    assert.deepEqual(parseRoute('/p/web/pipeline'), { kind: 'project', project: 'web', tab: 'workflow' }); // an old link
    for (const tab of ['prs', 'tasks', 'activity', 'settings', 'spend', 'ledger'] as const) assert.deepEqual(parseRoute(`/p/web/${tab}`), { kind: 'project', project: 'web', tab });
    assert.deepEqual(parseRoute('/p/web/insights'), { kind: 'insights', project: 'web' });
    assert.deepEqual(parseRoute('/p/my%20app/insights/'), { kind: 'insights', project: 'my app' });
    assert.deepEqual(parseRoute('/settings'), { kind: 'factory' });
    assert.deepEqual(parseRoute('/queue'), { kind: 'queue' });
    assert.deepEqual(parseRoute('/p/web/prs/9'), { kind: 'pr', project: 'web', pr: 9 });
    assert.deepEqual(parseRoute('/p/web/tasks/new'), { kind: 'newTask', project: 'web' });
    assert.deepEqual(parseRoute('/p/my%20app/tasks/7'), { kind: 'task', project: 'my app', task: 7 });
  });

  it('anything else is not found', () => {
    for (const p of ['/p/web/prs/abc', '/p/web/prs/0', '/p/web/prs/9/x', '/p', '/nope', '/p/web/wat', '/p/web/insights/spend', '/p/%E0%A4%A'])
      assert.deepEqual(parseRoute(p), { kind: 'notFound' }, p);
  });

  it('the app is served at the root: next.config sets no basePath', () => {
    const cfg = fs.readFileSync(new URL('../next.config.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(cfg, /basePath/);
  });
});

describe('insights and the pages that moved into it', () => {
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

  it('leaves every other page where it is', () => {
    for (const p of ['/', '/settings', '/ledger', '/p/web', '/p/web/settings', '/p/web/prs', '/p/web/tasks', '/p/web/insights', '/p/web/prs/9', '/nope'])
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
    assert.equal(loginStart(true, { passwordSet: false, authed: true }), 'open');
    assert.equal(loginStart(true, { passwordSet: true, authed: false }), 'form');
    assert.equal(loginStart(false, null), 'form');
  });

  it('knows the sign-in page before the browser URL is read, so the header never flashes there', () => {
    assert.equal(isLoginPage(null, '/login'), true);
    assert.equal(isLoginPage(null, '/p/_'), false);
    assert.equal(isLoginPage({ kind: 'login' }, '/'), true);
    assert.equal(isLoginPage({ kind: 'home' }, '/login'), false);
  });
});
