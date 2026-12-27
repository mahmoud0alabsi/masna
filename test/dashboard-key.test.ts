import assert from 'node:assert/strict';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { signInToken as desktopToken, signedFetch } from '../desktop/src/sign-in.ts';
import type { FactoryConfig } from '../src/config.ts';
import { KEY_FILE, dashboardKey, readDashboardKey, signInToken, signInTokenOk } from '../src/dashboard-key.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { createServer } from '../src/server.ts';
import { FactoryService } from '../src/service.ts';
import { project } from './helpers.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'masna-key-'));

/** A request with whatever Host it likes, which fetch does not allow. */
function raw(port: number, p: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: o.method ?? 'GET', headers: { host: `localhost:${port}`, ...o.headers } }, (res) => {
      let body = '';
      res.on('data', (d) => {
        body += d;
        if (res.headers['content-type']?.startsWith('text/event-stream')) req.destroy();
      });
      res.on('close', () => resolve({ status: res.statusCode!, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end(o.body);
  });
}

describe('the dashboard sign-in key', () => {
  it('is made once, long and random, and only its owner can read it', () => {
    const home = tmp();
    assert.equal(readDashboardKey(home), null);
    const key = dashboardKey(home);
    assert.match(key, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(dashboardKey(home), key);
    assert.equal(readDashboardKey(home), key);
    assert.notEqual(dashboardKey(tmp()), key);
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(home, KEY_FILE)).mode & 0o777, 0o600);
  });
  it('takes back a looser mode, and replaces a file that holds no key', () => {
    const home = tmp();
    const file = path.join(home, KEY_FILE);
    const key = dashboardKey(home);
    fs.chmodSync(file, 0o644);
    assert.equal(dashboardKey(home), key);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    fs.writeFileSync(file, '');
    assert.equal(readDashboardKey(home), null);
    assert.match(dashboardKey(home), /^[A-Za-z0-9_-]{43}$/);
  });
  it('signs a link that works for an hour, for this key only', () => {
    const key = dashboardKey(tmp());
    const now = 1_000_000;
    const token = signInToken(key, now);
    assert.ok(!token.includes(key));
    assert.ok(signInTokenOk(key, token, now + 59 * 60_000));
    assert.ok(!signInTokenOk(key, token, now + 61 * 60_000));
    assert.ok(!signInTokenOk(dashboardKey(tmp()), token, now));
    const [exp, mac] = token.split('.');
    assert.ok(!signInTokenOk(key, `${Number(exp) + 1}.${mac}`, now));
    for (const bad of ['', '.', key, `${exp}.`, `x.${mac}`]) assert.ok(!signInTokenOk(key, bad, now), bad);
  });
  it('is signed the same way by the desktop app', () => {
    const key = dashboardKey(tmp());
    assert.equal(desktopToken(key, 5000), signInToken(key, 5000));
  });
});

describe('a dashboard without a password asks for the sign-in', () => {
  const servers: http.Server[] = [];
  let service: FactoryService;
  let key = '';
  let port = 0;

  const listen = async () => {
    const s = createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service, dbKind: 'sqlite', actor: 'me@example.com', localKey: key });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    servers.push(s);
    return (s.address() as AddressInfo).port;
  };

  before(async () => {
    const home = tmp();
    const cfg: FactoryConfig = { home, deployment: 'individual', projects: [project('web')] };
    service = new FactoryService(cfg, await Ledger.open(new SqliteDb(':memory:')), { log: () => {} });
    (service as any).drain = async () => {};
    key = dashboardKey(home);
    port = await listen();
  });
  after(() => servers.forEach((s) => s.close()));

  const signIn = async (to = port) => {
    const r = await raw(to, `/login?token=${signInToken(key)}`);
    return String(r.headers['set-cookie']?.[0] ?? '').split(';')[0];
  };

  it('gives nothing for a localhost Host header alone', async () => {
    for (const p of ['/api/session', '/api/projects', '/api/ledger', '/api/tasks', '/api/queue', '/api/events', '/api/projects/web/decisions', '/api/tasks/1/proof/a.png']) {
      const r = await raw(port, p);
      assert.equal(r.status, 401, p);
      assert.deepEqual(JSON.parse(r.body), { error: 'sign in required', signIn: 'link' }, p);
    }
    const origin = `http://localhost:${port}`;
    const post = await raw(port, '/api/kill', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{"on":true}' });
    assert.equal(post.status, 401);
  });

  it('sends pages to the sign-in page, and leaves it, the assets and the health check open', async () => {
    for (const p of ['/', '/tasks', '/github-app/new', '/github-app/callback?code=a&state=b', '/p/web/inbox']) {
      const r = await raw(port, p);
      assert.equal(r.status, 303, p);
      assert.equal(r.headers.location, `/login?next=${encodeURIComponent(p)}`);
    }
    assert.equal((await raw(port, '/healthz')).status, 200);
    for (const p of ['/login', '/favicon.ico', '/brand/x.png', '/_next/static/x.js']) assert.ok(![303, 401].includes((await raw(port, p)).status), p);
  });

  it('trades a link for a cookie of 30 days, and goes where it was headed', async () => {
    const r = await raw(port, `/login?token=${signInToken(key)}&next=%2Ftasks`);
    assert.equal(r.status, 303);
    assert.equal(r.headers.location, '/tasks');
    const cookie = String(r.headers['set-cookie']?.[0]);
    assert.match(cookie, /^fs_session=\d+\.[\w-]+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=2592000$/);
    for (const next of ['//evil.example', 'https://evil.example', '/api/session', '/a\\b']) {
      const to = await raw(port, `/login?token=${signInToken(key)}&next=${encodeURIComponent(next)}`);
      assert.equal(to.headers.location, '/', next);
    }
  });

  it('refuses a bad or old link and the bare key', async () => {
    for (const token of ['nope', key, signInToken(key, Date.now() - 2 * 3600_000)]) {
      const r = await raw(port, `/login?token=${encodeURIComponent(token)}`);
      assert.equal(r.headers['set-cookie'], undefined, token);
      const post = await raw(port, '/api/login', { method: 'POST', headers: { origin: `http://localhost:${port}` }, body: JSON.stringify({ token, password: token }) });
      assert.equal(post.status, 401);
      assert.equal(post.headers['set-cookie'], undefined);
    }
  });

  it('works signed in, also after a restart, and still only on localhost', async () => {
    const cookie = await signIn();
    const session = await raw(port, '/api/session', { headers: { cookie } });
    assert.equal(session.status, 200);
    const { csrf, authed, passwordSet } = JSON.parse(session.body);
    assert.deepEqual({ authed, passwordSet }, { authed: true, passwordSet: false });
    const post = await raw(port, '/api/logout', {
      method: 'POST', headers: { cookie, origin: `http://localhost:${port}`, 'content-type': 'application/json', 'x-csrf-token': csrf }, body: '{}',
    });
    assert.equal(post.status, 200);
    const restarted = await listen();
    assert.equal((await raw(restarted, '/api/projects', { headers: { cookie } })).status, 200);
    assert.equal((await raw(port, '/api/projects', { headers: { cookie, host: 'evil.example' } })).status, 403);
  });

  it('signs in by POST too, which the desktop app uses when an answer is 401', async () => {
    const base = `http://127.0.0.1:${port}`;
    let jar = '';
    const fetchLike = async (url: string, init: RequestInit = {}) => {
      const r = await fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), ...(jar ? { cookie: jar } : {}) } });
      jar = r.headers.get('set-cookie')?.split(';')[0] ?? jar;
      return r;
    };
    const signed = signedFetch(fetchLike, base, () => key);
    assert.equal((await signed(`${base}/api/projects`)).status, 200);
    assert.ok(jar.startsWith('fs_session='));
    // With no key to read (another folder's Masna) the refusal is passed on.
    jar = '';
    assert.equal((await signedFetch(fetchLike, base, () => null)(`${base}/api/projects`)).status, 401);
  });
});

describe('masna serve and masna open', () => {
  const cli = path.join(import.meta.dirname, '..', 'src', 'cli.ts');
  const home = tmp();
  const env: NodeJS.ProcessEnv = { ...process.env, MASNA_HOME: home, MASNA_NO_UPDATE_CHECK: '1', NODE_NO_WARNINGS: '1' };
  delete env.MASNA_DASHBOARD_PASSWORD;
  delete env.MASNA_DESKTOP;
  delete env.MASNA_IN_CONTAINER;
  delete env.MASNA_PUBLIC_URL;
  delete env.PORT;
  let child: ChildProcess;
  let port = 0;
  let printed = '';

  before(async () => {
    const probe = http.createServer();
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
    port = (probe.address() as AddressInfo).port;
    await new Promise((r) => probe.close(r));
    child = spawn(process.execPath, [cli, 'serve', '--port', String(port)], { env, stdio: 'pipe' });
    child.stdout!.on('data', (d) => (printed += d));
    child.stderr!.on('data', (d) => (printed += d));
    for (let i = 0; i < 200 && !printed.includes('masna open'); i++) await new Promise((r) => setTimeout(r, 50));
  });
  after(() => child.kill());

  it('serve asks for the sign-in, and writes no link where it is not a person reading', async () => {
    assert.equal((await raw(port, '/api/session')).status, 401);
    assert.match(printed, /masna open/);
    assert.ok(!printed.includes('token='), printed);
    assert.ok(!printed.includes(readDashboardKey(home)!));
  });

  it('open prints a link that signs in', async () => {
    const { stdout } = await promisify(execFile)(process.execPath, [cli, 'open'], { env });
    const link = /http:\/\/127\.0\.0\.1:\d+\/login\?token=\S+/.exec(stdout)?.[0];
    assert.ok(link?.startsWith(`http://127.0.0.1:${port}/`), stdout);
    const r = await raw(port, new URL(link!).pathname + new URL(link!).search);
    assert.equal(r.status, 303);
    assert.ok(r.headers['set-cookie']);
  });
});
