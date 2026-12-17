import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { isLoginPage, loginStart, parseRoute, safeNext } from '../lib/route.ts';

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
    assert.deepEqual(parseRoute('/p/web/prs/9'), { kind: 'pr', project: 'web', pr: 9 });
    assert.deepEqual(parseRoute('/p/web/tasks/new'), { kind: 'newTask', project: 'web' });
    assert.deepEqual(parseRoute('/p/my%20app/tasks/7'), { kind: 'task', project: 'my app', task: 7 });
  });

  it('anything else is not found', () => {
    for (const p of ['/p/web/prs/abc', '/p/web/prs/0', '/p/web/prs/9/x', '/p', '/nope', '/p/web/wat', '/p/%E0%A4%A'])
      assert.deepEqual(parseRoute(p), { kind: 'notFound' }, p);
  });

  it('the app is served at the root: next.config sets no basePath', () => {
    const cfg = fs.readFileSync(new URL('../next.config.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(cfg, /basePath/);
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
