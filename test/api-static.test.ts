import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { inlineScriptHashes } from '../src/api/static.ts';
import type { FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { createServer } from '../src/server.ts';
import { FactoryService } from '../src/service.ts';
import { project } from './helpers.ts';

function fixture(): string {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-out-'));
  const put = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(out, rel)), { recursive: true });
    fs.writeFileSync(path.join(out, rel), text);
  };
  put('index.html', '<script>a()</script><script src="/x.js"></script><script>b()</script>');
  put('_next/static/a.js', 'console.log(1)');
  put('p/_/prs/_.html', '<p>PR SHELL</p>');
  put('p/_/tasks/_.html', '<p>TASK SHELL</p>');
  put('p/_/tasks/new.html', '<p>NEW TASK</p>');
  put('p/_/prs/_.txt', 'PR RSC');
  put('login.html', '<p>LOGIN</p>');
  put('insights.html', '<p>ALL INSIGHTS</p>');
  put('p/_/insights.html', '<p>PROJECT INSIGHTS</p>');
  put('404.html', '<script>nf()</script><p>NOTHING HERE</p>');
  return out;
}

describe('serving the dashboard app', () => {
  const servers: Server[] = [];
  let base = '';
  let noBundle = '';
  let locked = '';

  before(async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const cfg: FactoryConfig = { home: '/tmp', deployment: 'individual', projects: [project('web')] };
    const service = new FactoryService(cfg, ledger, { log: () => {}, tasks: null });
    const out = fixture();
    const listen = async (s: Server) => {
      await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
      servers.push(s);
      return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    };
    const common = { host: '127.0.0.1', port: 0, pollSeconds: 0, service, dbKind: 'sqlite' as const };
    base = await listen(createServer({ ...common, dashboardOut: out }));
    noBundle = await listen(createServer({ ...common, dashboardOut: path.join(out, 'missing') }));
    locked = await listen(createServer({ ...common, dashboardOut: out, dashboardPassword: 'pw' }));
  });
  after(() => servers.forEach((s) => s.close()));

  it('serves index, assets with long cache, and HTML with no-cache', async () => {
    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type')!, /text\/html/);
    assert.equal(page.headers.get('cache-control'), 'no-cache');
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    assert.equal((await fetch(base + '/')).status, 200);
    const js = await fetch(base + '/_next/static/a.js');
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type')!, /javascript/);
    assert.equal(js.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(js.headers.get('x-content-type-options'), 'nosniff');
  });

  it('a reload on a dynamic route gets its placeholder shell', async () => {
    const r = await fetch(base + '/p/web/prs/9');
    assert.equal(r.status, 200);
    assert.match(await r.text(), /PR SHELL/);
  });

  it('HTML CSP lists the sha256 of each inline script and no unsafe-inline for scripts', async () => {
    const csp = (await fetch(base + '/')).headers.get('content-security-policy')!;
    const h = (t: string) => `'sha256-${crypto.createHash('sha256').update(t).digest('base64')}'`;
    assert.ok(csp.includes(h('a()')) && csp.includes(h('b()')), csp);
    assert.doesNotMatch(/script-src[^;]*/.exec(csp)![0], /unsafe-inline/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.deepEqual(inlineScriptHashes('<script type="module" src="x"></script>'), []);
  });

  it('an exact file beats the placeholder', async () => {
    assert.match(await (await fetch(base + '/p/web/tasks/new')).text(), /NEW TASK/);
    assert.match(await (await fetch(base + '/p/web/tasks/12')).text(), /TASK SHELL/);
  });

  it('Insights for every project and a project\'s own Insights are two pages', async () => {
    const all = await fetch(base + '/insights?period=week');
    assert.equal(all.status, 200);
    assert.match(await all.text(), /ALL INSIGHTS/);
    assert.match(await (await fetch(base + '/p/web/insights')).text(), /PROJECT INSIGHTS/);
    // A project that is itself called "insights" still gets a project's page.
    assert.match(await (await fetch(base + '/p/insights/insights')).text(), /PROJECT INSIGHTS/);
  });

  it('path traversal and unknown paths are 404', async () => {
    for (const p of ['/%2e%2e/package.json', '/..%2fpackage.json', '/_next/%2e%2e/%2e%2e/package.json', '/a%5c..%5cb', '/x%00', '/nope/deeper'])
      assert.equal((await fetch(base + p)).status, 404, p);
  });

  it('an unknown app page gets the app 404 page with status 404 and its CSP', async () => {
    const r = await fetch(base + '/nope/deeper');
    assert.equal(r.status, 404);
    assert.match(await r.text(), /NOTHING HERE/);
    assert.match(r.headers.get('content-security-policy') ?? '', /sha256-/);
    const asset = await fetch(base + '/_next/static/missing.js');
    assert.equal(asset.status, 404);
    assert.doesNotMatch(await asset.text(), /NOTHING HERE/);
  });

  it('a missing bundle answers 503 with the build command; the API still works', async () => {
    const missing = await fetch(noBundle + '/p/web');
    assert.equal(missing.status, 503);
    const text = await missing.text();
    assert.match(text, /npm run dashboard:build/);
    assert.doesNotMatch(text, /<script/);
    assert.equal((await fetch(noBundle + '/api/session')).status, 200);
  });

  it('with a password and no session, a page redirects to the login with next', async () => {
    const r = await fetch(locked + '/p/web', { redirect: 'manual' });
    assert.equal(r.status, 303);
    assert.equal(r.headers.get('location'), '/login?next=%2Fp%2Fweb');
  });

  it('a client-navigation payload for a dynamic route falls back to _.txt', async () => {
    const r = await fetch(base + '/p/web/prs/9.txt');
    assert.equal(r.status, 200);
    assert.equal(await r.text(), 'PR RSC');
  });

  it('the login page and assets are served without a session', async () => {
    assert.equal((await fetch(locked + '/login', { redirect: 'manual' })).status, 200);
    assert.equal((await fetch(locked + '/_next/static/a.js', { redirect: 'manual' })).status, 200);
    const r = await fetch(locked + '/p/web?x=1', { redirect: 'manual' });
    assert.equal(r.headers.get('location'), '/login?next=%2Fp%2Fweb%3Fx%3D1');
  });

  it('the app never answers engine paths', async () => {
    const h = await fetch(base + '/healthz');
    assert.equal(h.status, 200);
    assert.match(h.headers.get('content-type') ?? '', /json/);
    const nope = await fetch(base + '/api/nope');
    assert.equal(nope.status, 404);
    assert.match(nope.headers.get('content-type') ?? '', /json/);
    assert.doesNotMatch(await nope.text(), /NOTHING HERE/);
  });

  it('other methods outside /api are 405 and change nothing', async () => {
    const { csrf } = await (await fetch(base + '/api/session')).json();
    const kill = await fetch(base + '/kill', {
      method: 'POST', redirect: 'manual',
      headers: { Origin: base, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `csrf=${encodeURIComponent(csrf)}&project=web&on=1`,
    });
    assert.equal(kill.status, 405);
    const projects = await (await fetch(base + '/api/projects')).json();
    assert.equal(projects[0].killed, false);
    const login = await fetch(locked + '/login', {
      method: 'POST', redirect: 'manual',
      headers: { Origin: locked, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'password=pw',
    });
    assert.equal(login.status, 405);
    assert.equal(login.headers.get('set-cookie'), null);
  });

  it('an old PR link is a 301 to the new page; signed out it goes to sign-in first', async () => {
    const r = await fetch(base + '/projects/web/prs/9', { redirect: 'manual' });
    assert.equal(r.status, 301);
    assert.equal(r.headers.get('location'), '/p/web/prs/9');
    const locked1 = await fetch(locked + '/projects/web/prs/9', { redirect: 'manual' });
    assert.equal(locked1.status, 303);
    assert.equal(locked1.headers.get('location'), '/login?next=%2Fprojects%2Fweb%2Fprs%2F9');
    const task = await fetch(locked + '/tasks/3', { redirect: 'manual' });
    assert.equal(task.status, 303);
    assert.equal(task.headers.get('location'), '/login?next=%2Ftasks%2F3');
  });

  it('an unknown old task gets the app 404 page', async () => {
    const r = await fetch(base + '/tasks/99', { redirect: 'manual' });
    assert.equal(r.status, 404);
    assert.match(await r.text(), /NOTHING HERE/);
  });

  it('an /app link with extra slashes or a backslash stays on the site', async () => {
    for (const p of ['/app//evil.com', '/app/%5Cevil.com']) {
      const r = await fetch(base + p, { redirect: 'manual' });
      assert.equal(r.status, 301, p);
      const loc = r.headers.get('location')!;
      assert.ok(loc.startsWith('/') && !loc.startsWith('//') && !loc.includes('\\'), `${p} -> ${loc}`);
    }
  });

  it('bare /api and /api/ answer JSON, never the app page', async () => {
    for (const p of ['/api', '/api/']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 404, p);
      assert.match(r.headers.get('content-type') ?? '', /json/, p);
      const locked1 = await fetch(locked + p, { redirect: 'manual' });
      assert.equal(locked1.status, 401, p);
      assert.match(locked1.headers.get('content-type') ?? '', /json/, p);
    }
  });

  it('a stale form post says the page moved and to reload', async () => {
    for (const b of [base, locked]) {
      const r = await fetch(b + '/tasks/3/approve', { method: 'POST', redirect: 'manual', headers: { Origin: b } });
      assert.equal(r.status, 405);
      assert.match(await r.text(), /moved[^\n]*reload/i);
    }
  });
});
