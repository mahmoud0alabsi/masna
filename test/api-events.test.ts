import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { ChangeWatcher } from '../src/api/events.ts';
import type { FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { createServer } from '../src/server.ts';
import { FactoryService } from '../src/service.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { FakeEnforceClient } from './fakes.ts';
import { FakeHost, project } from './helpers.ts';

describe('change watcher', () => {
  it('first check emits nothing; a new ledger event is emitted with project, pr and task', async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const w = new ChangeWatcher({ db: ledger.db });
    assert.deepEqual(await w.check(), []);
    await ledger.recordEvent('web', 'revert.revert_open', { pr: 12 });
    await ledger.recordEvent('web', 'task.planned', { task: 3 });
    assert.deepEqual(await w.check(), [
      { type: 'revert.revert_open', project: 'web', pr: 12, task: undefined },
      { type: 'task.planned', project: 'web', pr: undefined, task: 3 },
    ]);
    assert.deepEqual(await w.check(), []);
  });

  it('a write from another Ledger instance on the same database is seen', async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sf-ev-')), 'f.db');
    const a = await Ledger.open(new SqliteDb(file));
    const b = await Ledger.open(new SqliteDb(file)); // the CLI, in another process
    const w = new ChangeWatcher({ db: a.db });
    await w.check();
    await b.recordEvent('*', 'enforce.kill_on', { scope: 'global', by: 'cli' });
    assert.deepEqual((await w.check()).map((e) => [e.type, e.project]), [['enforce.kill_on', null]]);
  });

  it('agent run start/finish and job changes emit runs and jobs', async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const store = new TaskStore(ledger);
    const t = await store.create({ project: 'web', source: 'dashboard', title: 'T', body: '' });
    const w = new ChangeWatcher({ db: ledger.db });
    await w.check();
    const id = await store.startRun({ taskId: t.id, role: 'build', runner: 'x', startedAt: new Date().toISOString() });
    assert.deepEqual((await w.check()).map((e) => e.type), ['runs']);
    await store.finishRun(id, { exitCode: 0, ok: true, summary: '', usage: null, transcriptPath: null });
    assert.deepEqual((await w.check()).map((e) => e.type), ['runs']);
    await ledger.enqueue('web', 1, 'gate', 'test');
    assert.deepEqual((await w.check()).map((e) => e.type), ['jobs']);
    const job = (await ledger.claimNext())!;
    await ledger.completeJob(job.id);
    assert.deepEqual((await w.check()).map((e) => e.type), ['jobs']);
  });

  it('after a burst of more than 200 events the next check is current, not paging through the backlog', async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const w = new ChangeWatcher({ db: ledger.db });
    await w.check();
    for (let i = 0; i < 250; i++) await ledger.recordEvent('web', 'gate.decision', { pr: i });
    assert.equal((await w.check()).length, 200);
    await ledger.recordEvent('*', 'enforce.kill_on', {});
    assert.deepEqual((await w.check()).map((e) => e.type), ['enforce.kill_on']);
  });

  it('subscribe and unsubscribe; nudge delivers without waiting for the period', async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const w = new ChangeWatcher({ db: ledger.db, periodMs: 60_000 });
    await w.check();
    const got: string[] = [];
    const off = w.subscribe((e) => got.push(e.type));
    assert.equal(w.subscribers, 1);
    await ledger.recordEvent('web', 'x.y', {});
    await w.nudge();
    assert.deepEqual(got, ['x.y']);
    off();
    assert.equal(w.subscribers, 0);
  });
});

describe('/api/events', () => {
  const servers: Server[] = [];
  let base = '';
  let lockedBase = '';
  let watcherOf: (s: Server) => ChangeWatcher;
  let open: Server;

  before(async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const cfg: FactoryConfig = { home: '/tmp', deployment: 'individual', projects: [project('web', { mode: 'enforce', enforce: { ciChecks: ['test'] } })] };
    const service = new FactoryService(cfg, ledger, { hostFor: () => new FakeHost(), enforceClientFor: () => new FakeEnforceClient(), log: () => {}, tasks: null });
    (service as any).drain = async () => {};
    (service as any).poll = async () => {};
    const listen = async (s: Server) => {
      await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
      servers.push(s);
      return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    };
    open = createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service, dbKind: 'sqlite', actor: 'me@example.com' });
    base = await listen(open);
    lockedBase = await listen(createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service, dbKind: 'sqlite', dashboardPassword: 'pw' }));
    watcherOf = (s) => (s as any).changeWatcher as ChangeWatcher;
  });
  after(() => servers.forEach((s) => s.close()));

  it('closing the server ends open streams instead of waiting for them', async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const cfg: FactoryConfig = { home: '/tmp', deployment: 'individual', projects: [project('web')] };
    const svc = new FactoryService(cfg, ledger, { log: () => {}, tasks: null });
    const s = createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service: svc, dbKind: 'sqlite' });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const r = await fetch(`http://127.0.0.1:${(s.address() as AddressInfo).port}/api/events`);
    const reader = r.body!.getReader();
    await reader.read();
    const t0 = Date.now();
    await new Promise<void>((done) => s.close(() => done()));
    assert.ok(Date.now() - t0 < 1000);
  });

  it('is 401 without a session when a password is set', async () => {
    assert.equal((await fetch(lockedBase + '/api/events')).status, 401);
  });

  it('streams change events after an action, and unsubscribes on close', async () => {
    const ac = new AbortController();
    const r = await fetch(base + '/api/events', { signal: ac.signal });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type')!, /text\/event-stream/);
    const reader = r.body!.getReader();
    const dec = new TextDecoder();
    let text = '';
    const { csrf } = await (await fetch(base + '/api/session')).json();
    await fetch(base + '/api/kill', { method: 'POST', headers: { 'content-type': 'application/json', origin: base, 'x-csrf-token': csrf }, body: JSON.stringify({ project: 'web', on: true }) });
    const deadline = Date.now() + 3000;
    while (!/event: change\ndata: .*enforce\.kill_on/.test(text) && Date.now() < deadline) {
      const { value } = await reader.read();
      text += dec.decode(value);
    }
    assert.match(text, /^retry: 3000/m);
    assert.match(text, /event: change\ndata: \{"type":"enforce\.kill_on","project":"web"/);
    ac.abort();
    await new Promise((res) => setTimeout(res, 50));
    assert.equal(watcherOf(open).subscribers, 0);
  });
});
