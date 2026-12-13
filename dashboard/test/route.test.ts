import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { BASE } from '../lib/base.ts';
import { isLoginPage, loginStart, parseRoute, safeNext } from '../lib/route.ts';

describe('routes', () => {
  it('parses every page', () => {
    assert.deepEqual(parseRoute('/'), { kind: 'home' });
    assert.deepEqual(parseRoute(''), { kind: 'home' });
    assert.deepEqual(parseRoute('/login'), { kind: 'login' });
    assert.deepEqual(parseRoute('/ledger'), { kind: 'ledger' });
    assert.deepEqual(parseRoute('/tasks'), { kind: 'tasks' });
    assert.deepEqual(parseRoute('/tasks/new'), { kind: 'newTask' });
    assert.deepEqual(parseRoute('/p/web'), { kind: 'project', project: 'web', tab: 'orchestration' });
    assert.deepEqual(parseRoute('/p/web/'), { kind: 'project', project: 'web', tab: 'orchestration' });
    for (const tab of ['prs', 'tasks', 'settings', 'spend'] as const) assert.deepEqual(parseRoute(`/p/web/${tab}`), { kind: 'project', project: 'web', tab });
    assert.deepEqual(parseRoute('/p/web/prs/9'), { kind: 'pr', project: 'web', pr: 9 });
    assert.deepEqual(parseRoute('/p/web/tasks/new'), { kind: 'newTask', project: 'web' });
    assert.deepEqual(parseRoute('/p/my%20app/tasks/7'), { kind: 'task', project: 'my app', task: 7 });
  });

  it('anything else is not found', () => {
    for (const p of ['/p/web/prs/abc', '/p/web/prs/0', '/p/web/prs/9/x', '/p', '/nope', '/p/web/wat', '/p/%E0%A4%A'])
      assert.deepEqual(parseRoute(p), { kind: 'notFound' }, p);
  });

  it('BASE matches next.config basePath', () => {
    const cfg = fs.readFileSync(new URL('../next.config.ts', import.meta.url), 'utf8');
    assert.equal(/basePath:\s*'([^']*)'/.exec(cfg)?.[1], BASE);
  });
});

describe('safeNext', () => {
  it('keeps a path inside the app and refuses anything that leaves it', () => {
    assert.equal(safeNext('/app/p/web'), '/app/p/web');
    assert.equal(safeNext('https://evil.example'), '/app');
    assert.equal(safeNext('//evil.example'), '/app');
    assert.equal(safeNext('/app//evil.example'), '/app');
    assert.equal(safeNext('/application'), '/app');
    assert.equal(safeNext(null), '/app');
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
