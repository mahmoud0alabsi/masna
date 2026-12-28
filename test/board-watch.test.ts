import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RateLimit } from '../src/board/client.ts';
import type { PullResult } from '../src/board/sync.ts';
import { DEFAULT_BOARD_STATES } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { FactoryService } from '../src/service.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { FakeHost, project } from './helpers.ts';

const board = { url: 'https://github.com/users/dev/projects/1', tokenEnv: 'MASNA_BOARD_TOKEN', states: { ...DEFAULT_BOARD_STATES } };

async function setup() {
  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const calls = { pulls: 0 };
  const next: { result: PullResult; limit: RateLimit | null; error: string | null; hold: Promise<void> | null } = {
    result: { created: 0, updated: 0, commands: 0, touched: [] }, limit: null, error: null, hold: null,
  };
  const tracker = {
    pull: async () => {
      calls.pulls++;
      await next.hold;
      if (next.error) throw new Error(next.error);
      return next.result;
    },
    limit: () => next.limit,
  };
  const logs: string[] = [];
  const projects = [project('web', { pipeline: true, board }), project('plain', { pipeline: true })];
  const service = new FactoryService({ home: '/tmp', deployment: 'individual', projects }, ledger, {
    hostFor: () => new FakeHost(), classifier: () => null, log: (m) => logs.push(m),
    tasks: { store: new TaskStore(ledger), pipeline: {} as any, trackerFor: () => tracker as any },
  });
  service.stop(); // no worker picks up what the check queues
  const jobs = async () => (await ledger.jobsIn('queued')).map((j) => [j.project, j.kind, j.prNumber]);
  return { ledger, service, calls, next, logs, jobs };
}
const T = Date.parse('2026-12-28T12:00:00Z');

describe('watching the GitHub board', () => {
  it('checks boards only, every 15 seconds, and queues nothing when nothing changed', async () => {
    const c = await setup();
    await c.service.watchBoards(T);
    await c.service.watchBoards(T + 14_000);
    assert.equal(c.calls.pulls, 1);
    await c.service.watchBoards(T + 15_000);
    assert.equal(c.calls.pulls, 2);
    assert.deepEqual(await c.jobs(), []);
  });

  it('queues the tasks a check changed', async () => {
    const c = await setup();
    c.next.result = { created: 1, updated: 0, commands: 0, touched: [7] };
    await c.service.watchBoards(T);
    assert.deepEqual(await c.jobs(), [['web', 'task', 7]]);
  });

  it('waits longer when GitHub says few requests are left', async () => {
    const c = await setup();
    c.next.limit = { remaining: 500, limit: 5000, resetAt: T + 60 * 60_000 };
    await c.service.watchBoards(T);
    await c.service.watchBoards(T + 45_000);
    assert.equal(c.calls.pulls, 1);
    await c.service.watchBoards(T + 60_000);
    assert.equal(c.calls.pulls, 2);
  });

  it('after a failure waits a minute, and says the same failure once', async () => {
    const c = await setup();
    c.next.error = 'GitHub board 401: Bad credentials';
    await c.service.watchBoards(T);
    await c.service.watchBoards(T + 30_000);
    await c.service.watchBoards(T + 60_000);
    assert.equal(c.calls.pulls, 2);
    assert.equal(c.logs.filter((m) => m.includes('Bad credentials')).length, 1);
  });

  it('says so when the board has no token, and looks for one once a minute, not every second', async () => {
    const c = await setup();
    let looked = 0;
    (c.service.tasks as any).trackerFor = () => (looked++, null);
    await c.service.watchBoards(T);
    await c.service.watchBoards(T + 1_000);
    assert.equal(looked, 1);
    await c.service.watchBoards(T + 60_000);
    assert.equal(looked, 2);
    assert.deepEqual(await c.service.syncBoards(undefined, T + 61_000), { boards: 1, created: 0, errors: ['web: the token in MASNA_BOARD_TOKEN is not set'] });
  });

  it('never runs two checks of one board at once', async () => {
    const c = await setup();
    let done!: () => void;
    c.next.hold = new Promise<void>((r) => (done = r));
    const a = c.service.syncBoards();
    const b = c.service.syncBoards();
    done();
    await Promise.all([a, b]);
    assert.equal(c.calls.pulls, 1);
  });

  it('checks at once when asked, says what came of it, and not twice within 5 seconds', async () => {
    const c = await setup();
    c.next.result = { created: 2, updated: 0, commands: 0, touched: [] };
    await c.service.watchBoards(T);
    assert.deepEqual(await c.service.syncBoards(undefined, T + 2_000), { boards: 1, created: 0, errors: [] });
    assert.deepEqual(await c.service.syncBoards(undefined, T + 6_000), { boards: 1, created: 2, errors: [] });
    c.next.error = 'GitHub board: no such project';
    assert.deepEqual(await c.service.syncBoards(['web'], T + 20_000), { boards: 1, created: 0, errors: ['web: GitHub board: no such project'] });
    assert.deepEqual(await c.service.syncBoards(['plain'], T + 40_000), { boards: 0, created: 0, errors: [] });
  });
});
