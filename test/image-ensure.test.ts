import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ensureImage } from '../src/agents/build-image.ts';
import { Sandbox, type Exec } from '../src/agents/runner.ts';
import { agentImageTag } from '../src/agents/stacks.ts';

const tag = agentImageTag({ stack: 'node' });
const cfg = { projects: [] };
const done = (code: number, stderr = '') => ({ code, stdout: '', stderr, timedOut: false });

function docker(present: boolean, buildCode = 0) {
  const calls: string[] = [];
  const exec: Exec = async (_c, args) => {
    calls.push(args[0]);
    if (args[0] === 'image') return done(present ? 0 : 1);
    if (args[0] === 'build') return done(buildCode, buildCode ? 'no space left' : '');
    return done(0);
  };
  return { exec, calls };
}

test('a missing Masna image is built once, however many runs ask', async () => {
  const d = docker(false);
  assert.deepEqual(await Promise.all([ensureImage(d.exec, cfg, tag, () => {}), ensureImage(d.exec, cfg, tag, () => {})]), [null, null]);
  assert.equal(d.calls.filter((c) => c === 'build').length, 1);
});

test('an image that is there, or that is not Masna’s, is left alone', async () => {
  const there = docker(true);
  await ensureImage(there.exec, cfg, tag, () => {});
  await ensureImage(there.exec, cfg, 'my/own:1', () => {});
  assert.ok(!there.calls.includes('build'));
});

test('a build that fails stops the run with words', async () => {
  const d = docker(false, 1);
  const sb = new Sandbox(d.exec, tag, () => ensureImage(d.exec, cfg, tag, () => {}));
  const r = await sb.run({ workdir: '/tmp', command: ['true'], env: {}, timeoutMs: 1000, network: false });
  assert.equal(r.code, 125);
  assert.match(r.stderr, /could not be built[\s\S]*no space left/);
  assert.ok(!d.calls.includes('run'));
});
