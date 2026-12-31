import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type { FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { parsePolicy } from '../src/policy.ts';
import { createServer } from '../src/server.ts';
import { FactoryService } from '../src/service.ts';
import { Pipeline } from '../src/tasks/pipeline.ts';
import { TaskStore } from '../src/tasks/store.ts';
import type { TaskSystem } from '../src/tasks/wiring.ts';
import { FakeEnforceClient } from './fakes.ts';
import { examplePolicyText, FakeHost, project } from './helpers.ts';

function taskSystem(store: TaskStore, cfg: FactoryConfig): TaskSystem {
  const policy = parsePolicy('version: 1\n');
  const pipeline = new Pipeline({
    store, cfg,
    runnerFor: () => { throw new Error('no agents here'); },
    sandbox: { available: async () => false, run: async () => ({ code: 1, stdout: '', stderr: '', timedOut: false }) },
    workspace: {} as any,
    writerFor: () => ({}) as any,
    trackerFor: () => null,
    loadPolicy: async () => ({ policy, defaultBranch: 'main' }),
    enqueue: async () => {},
    log: () => {},
  } as any);
  return { store, pipeline, trackerFor: () => null };
}

describe('dashboard JSON API', () => {
  const servers: Server[] = [];
  let base = '';
  let teamBase = '';
  let anonTeamBase = '';
  let service: FactoryService;
  let store: TaskStore;
  let home = '';
  let host: FakeHost;

  before(async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    store = new TaskStore(ledger);
    host = new FakeHost();
    host.files.set('main:.masna/policy.yml', examplePolicyText);
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-home-'));
    const cfg: FactoryConfig = { home, deployment: 'individual', projects: [project('web', { mode: 'enforce', enforce: { ciChecks: ['test'] }, pipeline: true })] };
    const mk = (c: FactoryConfig) => {
      const s = new FactoryService(c, ledger, { hostFor: () => host, enforceClientFor: () => new FakeEnforceClient(), log: () => {}, tasks: taskSystem(store, c) });
      (s as any).drain = async () => {};
      (s as any).poll = async () => {};
      return s;
    };
    service = mk(cfg);
    const teamCfg: FactoryConfig = { ...cfg, deployment: 'team' };
    const listen = async (s: Server) => {
      await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
      servers.push(s);
      return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    };
    base = await listen(createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service, dbKind: 'sqlite', actor: 'me@example.com' }));
    teamBase = await listen(createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service: mk(teamCfg), dbKind: 'sqlite', dashboardPassword: 'pw' }));
    anonTeamBase = await listen(createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service: mk(teamCfg), dbKind: 'sqlite' }));
  });
  after(() => servers.forEach((s) => s.close()));

  it('answers what is new, and marks it seen only with the CSRF token', async () => {
    const view = async () => (await fetch(`${base}/api/releases`)).json() as Promise<{ current: string; latest: { version: string } | null; unseen: unknown[] }>;
    const before = await view();
    assert.equal(before.latest?.version, before.current);
    assert.equal((await fetch(`${base}/api/releases/seen`, { method: 'POST' })).status, 403);
    const { csrf } = (await (await fetch(`${base}/api/session`)).json()) as { csrf: string };
    const r = await fetch(`${base}/api/releases/seen`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base }, body: '{}' });
    assert.equal(r.status, 200);
    assert.deepEqual((await view()).unseen, []);
  });

  const session = async (b: string, cookie = '') => (await fetch(b + '/api/session', { headers: cookie ? { cookie } : {} })).json();
  const post = (b: string, path: string, body: unknown, headers: Record<string, string>) =>
    fetch(b + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

  it('with a password, every /api route is 401 without a session', async () => {
    for (const p of ['/api/session', '/api/projects', '/api/projects/web/orchestration', '/api/ledger', '/api/tasks'])
      assert.equal((await fetch(teamBase + p)).status, 401, p);
  });

  it('answers for the shared memory, counting your own lines and surviving a PR lookup that fails', async () => {
    host.files.set('main:.masna/memory.md', '## Everywhere\n- A line you wrote.\n- [m1] Use pnpm. (comment, PR 1)\n');
    await store.setCursor('memory:web', JSON.stringify({ pr: { number: 404, url: 'https://github.com/acme/web/pull/404' } }));
    const res = await fetch(base + '/api/projects/web/memory');
    assert.equal(res.status, 200);
    const view = await res.json();
    assert.deepEqual([view.state, view.notes, view.pr], ['present', 2, null]);
  });

  it('session tells the app what this viewer may do', async () => {
    const s = await session(base);
    assert.equal(s.actor, 'me@example.com');
    assert.equal(s.deployment, 'individual');
    assert.equal(s.can.approve, true);
    assert.equal(s.can.merge, true);
    assert.equal(typeof s.csrf, 'string');
    const anon = await session(anonTeamBase);
    assert.deepEqual(anon.can, { killOn: true, killOff: false, tiers: false, approve: false, merge: false, tasks: true, recheck: true, retryJobs: false, config: false });
  });

  it('read routes answer JSON', async () => {
    const projects = await (await fetch(base + '/api/projects')).json();
    assert.equal(projects[0].id, 'web');
    assert.equal(projects[0].repo, 'acme/web');
    assert.ok('advisoryChannel' in projects[0] && 'policyPath' in projects[0]);
    const o = await (await fetch(base + '/api/projects/web/orchestration')).json();
    assert.ok(o.strip && Array.isArray(o.items));
    assert.equal((await fetch(base + '/api/projects/nope/orchestration')).status, 404);
    assert.equal((await fetch(base + '/api/projects/web/prs/12345')).status, 404);
    const prs = await (await fetch(base + '/api/projects/web/prs?filter=all')).json();
    assert.equal(prs.filter, 'all');
    for (const p of ['/api/tasks', '/api/projects/web/tasks', '/api/projects/web/settings', '/api/projects/web/spend', '/api/spend', '/api/ledger?project=web'])
      assert.equal((await fetch(base + p)).status, 200, p);
  });

  it('POST without the CSRF header, with a wrong one, cross-origin, or without Origin is 403 and changes nothing', async () => {
    const { csrf } = await session(base);
    const body = { project: 'web', on: true };
    assert.equal((await post(base, '/api/kill', body, { origin: base })).status, 403);
    assert.equal((await post(base, '/api/kill', body, { origin: base, 'x-csrf-token': 'nope' })).status, 403);
    assert.equal((await post(base, '/api/kill', body, { origin: 'https://evil.example', 'x-csrf-token': csrf })).status, 403);
    assert.equal((await post(base, '/api/kill', body, { 'x-csrf-token': csrf })).status, 403);
    assert.equal((await service.enforce!.state.killed('web')).on, false);
  });

  it('POST with a form body is refused (JSON only)', async () => {
    const { csrf } = await session(base);
    const r = await fetch(base + '/api/kill', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, 'x-csrf-token': csrf }, body: 'project=web&on=1' });
    assert.equal(r.status, 415);
  });

  it('a valid JSON action runs and returns ActionResult', async () => {
    const { csrf } = await session(base);
    const r = await post(base, '/api/tasks', { project: 'web', title: 'From the API', body: 'b' }, { origin: base, 'x-csrf-token': csrf });
    assert.equal(r.status, 200);
    const res = await r.json();
    assert.equal(res.ok, true);
    const t = await (await fetch(base + `/api/tasks/${res.id}`)).json();
    assert.equal(t.task.title, 'From the API');
    const bad = await post(base, '/api/tasks', { project: 'web', title: '  ' }, { origin: base, 'x-csrf-token': csrf });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /title/);
  });

  it('what a person asks of a task goes through the same checks as every action', async () => {
    const { csrf } = await session(base);
    const h = { origin: base, 'x-csrf-token': csrf };
    for (const p of ['/api/tasks/1/findings/fix', '/api/tasks/1/findings/dismiss', '/api/tasks/1/findings/restore', '/api/tasks/1/send-back', '/api/tasks/1/hint']) {
      assert.equal((await post(base, p, { keys: ['k'], key: 'k', note: 'n' }, { origin: base, 'x-csrf-token': 'nope' })).status, 403, `${p} without the token`);
      assert.equal((await post(base, p, { keys: ['k'], key: 'k', note: 'n' }, { origin: 'https://evil.example', 'x-csrf-token': csrf })).status, 403, `${p} from another site`);
      const r = await post(base, p.replace('/1/', '/99999/'), { keys: ['k'], key: 'k', note: 'n' }, h);
      assert.equal(r.status, 404, `${p} reaches the action`);
      assert.deepEqual(await r.json(), { ok: false, status: 404, error: 'No such task.' });
    }
    assert.equal((await post(base, '/api/tasks/1/findings/other', {}, h)).status, 404);
  });

  it('the anonymous team API may stop but not start', async () => {
    const { csrf } = await session(anonTeamBase);
    const h = { origin: anonTeamBase, 'x-csrf-token': csrf };
    assert.equal((await post(anonTeamBase, '/api/kill', { project: 'web', on: false }, h)).status, 403);
    assert.equal((await post(anonTeamBase, '/api/projects/web/tier', { tier: 'low', on: true, force: false }, h)).status, 403);
  });

  it('kill without a boolean on is 400 and changes nothing', async () => {
    const { csrf } = await session(base);
    const h = { origin: base, 'x-csrf-token': csrf };
    await post(base, '/api/kill', { project: 'web', on: true }, h);
    assert.equal((await post(base, '/api/kill', { project: 'web' }, h)).status, 400);
    assert.equal((await post(base, '/api/kill', { project: 'web', on: 'false' }, h)).status, 400);
    assert.equal((await service.enforce!.state.killed('web')).on, true);
    await post(base, '/api/kill', { project: 'web', on: false }, h);
  });

  // On Windows the closed connection can overtake the answer.
  it('a body over 128 KB is 413', { skip: process.platform === 'win32' }, async () => {
    const { csrf } = await session(base);
    const r = await post(base, '/api/tasks', { project: 'web', title: 'x', body: 'y'.repeat(200 * 1024) }, { origin: base, 'x-csrf-token': csrf });
    assert.equal(r.status, 413);
  });

  it('a body that is not JSON is 400', async () => {
    const { csrf } = await session(base);
    const r = await fetch(base + '/api/kill', { method: 'POST', headers: { 'content-type': 'application/json', origin: base, 'x-csrf-token': csrf }, body: '{nope' });
    assert.equal(r.status, 400);
  });

  it('api/login sets a session cookie; wrong password is 401; logout clears it', async () => {
    const wrong = await post(teamBase, '/api/login', { password: 'no' }, { origin: teamBase });
    assert.equal(wrong.status, 401);
    const r = await post(teamBase, '/api/login', { password: 'pw' }, { origin: teamBase });
    assert.equal(r.status, 200);
    const cookie = r.headers.get('set-cookie')!.split(';')[0];
    const s = await session(teamBase, cookie);
    assert.equal(s.authed, true);
    const out = await post(teamBase, '/api/logout', {}, { origin: teamBase, cookie, 'x-csrf-token': s.csrf });
    assert.equal(out.status, 200);
    assert.match(out.headers.get('set-cookie')!, /Max-Age=0/);
    assert.equal((await post(teamBase, '/api/login', { password: 'pw' }, {})).status, 403);
  });

  it('proof images come from /api/tasks/:id/proof/:file', async () => {
    fs.mkdirSync(path.join(home, 'proof', '3'), { recursive: true });
    fs.writeFileSync(path.join(home, 'proof', '3', 'after-home-1280.png'), Buffer.from([0x89, 0x50]));
    const r = await fetch(base + '/api/tasks/3/proof/after-home-1280.png');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/png');
    assert.equal(r.headers.get('content-security-policy'), "default-src 'none'");
    for (const f of ['..%2Fx.png', 'A.PNG', 'missing.png']) assert.equal((await fetch(base + `/api/tasks/3/proof/${f}`)).status, 404, f);
  });

  it('a non-loopback Host without a password is refused for /api and for app pages', async () => {
    const u = new URL(base);
    const http = await import('node:http');
    for (const path of ['/api/projects', '/']) {
      const status = await new Promise<number>((resolve, reject) => {
        http.get({ host: u.hostname, port: u.port, path, headers: { Host: 'evil.example' } }, (r) => {
          r.resume();
          resolve(r.statusCode!);
        }).on('error', reject);
      });
      assert.equal(status, 403, path);
    }
  });

  it('with a password and no session, an app page redirects to sign-in and /api is 401', async () => {
    const page = await fetch(teamBase + '/p/web', { redirect: 'manual' });
    assert.equal(page.status, 303);
    assert.equal(page.headers.get('location'), '/login?next=%2Fp%2Fweb');
    const api = await fetch(teamBase + '/api/projects');
    assert.equal(api.status, 401);
    assert.match(api.headers.get('content-type') ?? '', /json/);
  });

  it('POST /api/tasks creates a task and needs CSRF', async () => {
    const before = (await store.list()).length;
    const refused = await post(base, '/api/tasks', { project: 'web', title: 'No token', body: 'b' }, { origin: base });
    assert.equal(refused.status, 403);
    assert.equal((await store.list()).length, before);
    const { csrf } = await session(base);
    const r = await post(base, '/api/tasks', { project: 'web', title: 'With token', body: 'b' }, { origin: base, 'x-csrf-token': csrf });
    assert.equal(r.status, 200);
    const res = await r.json();
    assert.equal(res.ok, true);
    assert.equal(typeof res.id, 'number');
  });

  it('settings carry kill state, drop-backs, the repo policy ceiling and each tier', async () => {
    const st = service.enforce!.state;
    await st.setKill('web', true, 'test');
    await st.setTier('web', 'low', true, 'test', { force: true }); // only a tier that is on drops back
    assert.equal(await st.dropBack('web', 'low', 'a revert', 7), true);
    try {
      const v = await (await fetch(base + '/api/projects/web/settings')).json();
      assert.equal(v.enforce.killed.on, true);
      assert.equal(v.enforce.dropBacks.length, 1);
      assert.equal(v.enforce.policyAuto.medium, 'human');
      assert.deepEqual(v.enforce.tiers.map((t: { tier: string }) => t.tier).sort(), ['low', 'medium']);
    } finally {
      await st.setKill('web', false, 'test');
    }
  });

  it('unknown api path is 404 JSON', async () => {
    const r = await fetch(base + '/api/nope');
    assert.equal(r.status, 404);
    assert.ok((await r.json()).error);
  });
});
