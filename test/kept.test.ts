import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { SqliteDb } from '../src/db.ts';
import { KeptReads, Late } from '../src/kept.ts';
import { Ledger } from '../src/ledger.ts';
import { createServer } from '../src/server.ts';
import { FactoryService } from '../src/service.ts';
import { FakeHost, project } from './helpers.ts';

describe('kept reads', () => {
  const make = async () => {
    const db = (await Ledger.open(new SqliteDb(':memory:'))).db;
    const told: unknown[] = [];
    const kept = new KeptReads(db);
    kept.onChanged = (about) => told.push(about);
    return { db, kept, told };
  };
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const T = Date.parse('2026-12-29T10:00:00Z');
  const o = (now: number, more = {}) => ({ freshMs: 60_000, waitMs: 1000, about: { project: 'web', pr: 3 }, now, ...more });

  it('answers with the last read at once, reads again behind it, and says when it changed', async () => {
    const { kept, told } = await make();
    let value = 'one';
    let land: (() => void) | null = null;
    let slow = false;
    const read = async () => {
      if (slow) await new Promise<void>((r) => (land = r));
      return value;
    };
    assert.deepEqual(await kept.get('k', read, o(T)), { value: 'one' });
    value = 'two';
    slow = true;
    assert.deepEqual(await kept.get('k', read, o(T + 61_000)), { value: 'one' });
    assert.deepEqual(told, []);
    land!();
    await tick();
    assert.deepEqual(told, [{ project: 'web', pr: 3 }]);
    assert.deepEqual(await kept.get('k', read, o(T + 62_000)), { value: 'two' });
  });

  it('says nothing when a new read finds the same answer', async () => {
    const { kept, told } = await make();
    await kept.get('k', async () => 'same', o(T));
    await kept.get('k', async () => 'same', o(T + 61_000));
    await tick();
    assert.deepEqual(told, []);
  });

  it('keeps a final answer across a restart and never reads it again', async () => {
    const { db, kept } = await make();
    let calls = 0;
    const read = async () => ++calls;
    const final = { final: () => true };
    await kept.get('k', read, o(T, final));
    await tick();
    const after = new KeptReads(db);
    assert.deepEqual(await after.get('k', read, o(T + 24 * 3600_000, final)), { value: 1 });
    assert.equal(calls, 1);
  });

  it('gives the error once an answer GitHub no longer confirms is old, and reads again after a minute', async () => {
    const { kept } = await make();
    let broken = false;
    let calls = 0;
    const read = async () => {
      calls++;
      if (broken) throw new Error('GitHub 502');
      return 'ok';
    };
    await kept.get('k', read, o(T));
    broken = true;
    assert.deepEqual(await kept.get('k', read, o(T + 61_000)), { value: 'ok' });
    await tick();
    assert.match((await kept.get('k', read, o(T + 11 * 60_000)) as { error: Error }).error.message, /502/);
    await tick();
    const before = calls;
    await kept.get('k', read, o(T + 11 * 60_000 + 1000));
    assert.equal(calls, before);
  });

  it('forgets an answer Masna itself made out of date', async () => {
    const { kept } = await make();
    let value = 'one';
    await kept.get('k', async () => value, o(T));
    value = 'two';
    await kept.forget('k');
    assert.deepEqual(await kept.get('k', async () => value, o(T + 1000)), { value: 'two' });
  });
});

describe('a first read that is slow', () => {
  it('is reported as late, and the pages are told whether it then answers or fails', async () => {
    const kept = new KeptReads((await Ledger.open(new SqliteDb(':memory:'))).db);
    const told: string[] = [];
    kept.onChanged = (about) => told.push(about.project);
    for (const fails of [false, true]) {
      let land!: () => void;
      const read = async () => {
        await new Promise<void>((r) => (land = r));
        if (fails) throw new Error('GitHub 502');
        return 'ok';
      };
      const project = fails ? 'bad' : 'good';
      const first = (await kept.get(project, read, { freshMs: 60_000, waitMs: 5, about: { project } })) as { error: Error };
      assert.ok(first.error instanceof Late);
      land();
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.deepEqual(told, ['good', 'bad']);
  });
});

describe('the server', () => {
  it('tells the open pages when a newer answer from GitHub is in', async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const service = new FactoryService({ home: '/tmp', deployment: 'individual', projects: [project('web')] }, ledger, { hostFor: () => new FakeHost(), log: () => {}, tasks: null } as any);
    const server = createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service, dbKind: 'sqlite', actor: 'me@example.com' });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const stop = new AbortController();
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/events`, { signal: stop.signal });
      const reader = res.body!.getReader();
      let text = '';
      setTimeout(() => service.kept.onChanged({ project: 'web', pr: 3 }), 20);
      while (!text.includes('"github"')) text += new TextDecoder().decode((await reader.read()).value);
      assert.match(text, /\{"type":"github","project":"web","pr":3\}/);
    } finally {
      stop.abort();
      server.close();
      server.closeAllConnections();
    }
  });
});
