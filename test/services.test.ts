import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Exec } from '../src/agents/runner.ts';
import { withServices } from '../src/agents/services.ts';
import { parsePolicy } from '../src/policy.ts';

const SERVICES = { postgres: { image: 'postgres:18', env: { POSTGRES_PASSWORD: 'ci-only' }, ready: 'pg_isready' }, redis: { image: 'redis:8-alpine', env: {} } };
const ok = { code: 0, stdout: 'true', stderr: '', timedOut: false };

function fake(answer: (args: string[]) => Partial<typeof ok> | void = () => {}) {
  const calls: { args: string[]; env?: Record<string, string> }[] = [];
  const exec: Exec = async (_cmd, args, o) => (calls.push({ args, env: o?.env }), { ...ok, ...(answer(args) ?? {}) });
  return { calls, exec, verbs: () => calls.map((c) => c.args.slice(0, c.args[0] === 'network' ? 2 : 1).join(' ')) };
}
const unready = { code: 0, stdout: '', stderr: '', timedOut: false };

describe('services beside a test run', () => {
  it('starts each on a private network under its name, runs, and removes everything', async () => {
    const d = fake();
    let network = '';
    const r = await withServices(d.exec, SERVICES, async (n) => ((network = n), 'ran'));
    assert.deepEqual(r, { value: 'ran' });
    const start = d.calls.find((c) => c.args[0] === 'run')!;
    assert.deepEqual(start.args.slice(start.args.indexOf('--network'), start.args.indexOf('--network') + 4), ['--network', network, '--network-alias', 'postgres']);
    assert.ok(start.args.includes('POSTGRES_PASSWORD') && !start.args.join(' ').includes('ci-only'), 'values go in the environment, not the command line');
    assert.equal(start.env!.POSTGRES_PASSWORD, 'ci-only');
    assert.deepEqual(d.verbs().slice(-3), ['rm', 'rm', 'network rm']);
  });

  it('does not run the work when a service never becomes ready, says why, and still cleans up', async () => {
    const d = fake((a) => (a[0] === 'exec' ? { code: 1 } : a[0] === 'logs' ? { stdout: 'FATAL: no password' } : undefined));
    let ran = false;
    const r = await withServices(d.exec, SERVICES, async () => (ran = true), { waitMs: 20, pollMs: 5 });
    assert.equal(ran, false);
    assert.match((r as { unavailable: string }).unavailable, /service postgres was not ready.*FATAL: no password/s);
    assert.equal(d.verbs().at(-1), 'network rm');
  });

  it('cleans up when the work throws', async () => {
    const d = fake();
    await assert.rejects(withServices(d.exec, SERVICES, async () => { throw new Error('boom'); }), /boom/);
    assert.equal(d.verbs().at(-1), 'network rm');
  });
});

describe('services in the policy', () => {
  const policy = (pipeline: string) => parsePolicy(`version: 1\ndefault_tier: high\npipeline:\n${pipeline}`);

  it('reads services and the variables for tests', () => {
    const p = policy('  services:\n    redis: { image: "redis:8-alpine", ready: redis-cli ping }\n  env: { TEST_REDIS_URL: "redis://redis:6379/0" }\n').pipeline;
    assert.deepEqual(p.services, { redis: { image: 'redis:8-alpine', env: {}, ready: 'redis-cli ping' } });
    assert.deepEqual(p.env, { TEST_REDIS_URL: 'redis://redis:6379/0' });
  });

  it('refuses names and variables that would reach the docker command itself', () => {
    for (const bad of ['  services: { Bad_Name: { image: x } }\n', '  services: { a: {} }\n', '  services: { a: { image: "--privileged" } }\n', '  env: { DOCKER_HOST: x }\n', '  env: { PATH: x }\n', '  services: { a: { image: x, env: { "A=B": 1 } } }\n']) {
      assert.throws(() => policy(bad), Error, bad);
    }
  });
});
