import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Sandbox, type Exec } from '../src/agents/runner.ts';
import { runningContainers, stopContainers } from '../src/agents/running.ts';

describe('containers at shutdown', () => {
  it('stops the ones still running, by name, and nothing when idle', async () => {
    const calls: string[][] = [];
    const start = ((cmd: string, args: string[]) => {
      calls.push([cmd, ...args]);
      return { on: () => {}, unref: () => {} };
    }) as unknown as Parameters<typeof stopContainers>[0];
    stopContainers(start);
    assert.deepEqual(calls, []);

    let finish = () => {};
    const exec: Exec = () => new Promise((r) => (finish = () => r({ code: 0, stdout: '', stderr: '', timedOut: false })));
    const run = new Sandbox(exec, 'img').run({ workdir: '/w', command: ['true'], env: {}, timeoutMs: 1000, network: false });
    const [name] = runningContainers();
    assert.match(name!, /^sf-/);
    stopContainers(start);
    assert.deepEqual(calls, [['docker', 'kill', name]]);
    finish();
    await run;
    assert.deepEqual(runningContainers(), []);
  });
});
