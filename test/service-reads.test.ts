import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { FactoryService } from '../src/service.ts';
import { examplePolicyText, FakeHost, project } from './helpers.ts';

describe('service reads for the dashboard', () => {
  const make = async (host: FakeHost) => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const cfg: FactoryConfig = { home: '/tmp', deployment: 'individual', projects: [project('web')] };
    return new FactoryService(cfg, ledger, { hostFor: () => host, log: () => {}, tasks: null } as any);
  };

  it('asks GitHub for checks once a minute even when the read fails', async () => {
    const host = new FakeHost();
    let calls = 0;
    (host as any).listChecks = async () => {
      calls++;
      throw new Error('GitHub is down');
    };
    const service = await make(host);
    assert.equal(await service.checkRunsFor('web', 'abc'), null);
    assert.equal(await service.checkRunsFor('web', 'abc'), null);
    assert.equal(calls, 1);
  });

  it('reads tripwire reasons from the policy, and keeps the built-ins when it cannot', async () => {
    const host = new FakeHost();
    host.files.set('main:.factory/policy.yml', examplePolicyText);
    const r = await (await make(host)).tripwireReasons('web');
    assert.equal(r.database, 'schema and data changes');
    assert.ok(r['review-controls']);
    const none = await (await make(new FakeHost())).tripwireReasons('web');
    assert.equal(none.database, undefined);
    assert.ok(none['test-weakening']);
  });
  it('gives up on a slow check read and shares the read already in flight', async () => {
    const host = new FakeHost();
    let calls = 0;
    (host as any).listChecks = () => {
      calls++;
      return new Promise(() => {});
    };
    const service = await make(host);
    service.readTimeoutMs = 30;
    const started = Date.now();
    const [a, b] = await Promise.all([service.checkRunsFor('web', 'abc'), service.checkRunsFor('web', 'abc')]);
    assert.equal(a, null);
    assert.equal(b, null);
    assert.ok(Date.now() - started < 1000);
    assert.equal(await service.checkRunsFor('web', 'abc'), null);
    assert.equal(calls, 1);
  });

  it('gives up on a slow policy read and keeps the built-in reasons', async () => {
    const host = new FakeHost();
    let calls = 0;
    host.readFile = () => {
      calls++;
      return new Promise(() => {});
    };
    const service = await make(host);
    service.readTimeoutMs = 30;
    const [r] = await Promise.all([service.tripwireReasons('web'), service.tripwireReasons('web')]);
    assert.ok(r['review-controls']);
    assert.equal(calls, 1);
  });
  it('tries an unreadable policy again after a minute', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const host = new FakeHost();
    let broken = true;
    const read = host.readFile.bind(host);
    host.readFile = async (ref: string, p: string) => {
      if (broken) throw new Error('GitHub is down');
      return read(ref, p);
    };
    host.files.set('main:.factory/policy.yml', examplePolicyText);
    const service = await make(host);
    assert.equal((await service.tripwireReasons('web')).database, undefined);
    broken = false;
    t.mock.timers.tick(61_000);
    assert.equal((await service.tripwireReasons('web')).database, 'schema and data changes');
  });
});
