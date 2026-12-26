// The weekly rebuild of the agent images.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ImageUpdater } from '../src/agents/image-update.ts';
import type { Exec } from '../src/agents/runner.ts';
import { loadConfig, saveConfig } from '../src/config.ts';

const NOW = Date.parse('2027-01-10T00:00:00Z');

function setup(o: { created?: string; fail?: 'build' | 'run'; busy?: boolean; agentUpdates?: boolean } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'update-'));
  const calls: string[][] = [];
  const exec: Exec = async (_cmd, args) => {
    calls.push(args);
    if (args[0] === 'image') return { code: 0, stdout: `sha256:old ${o.created ?? '2027-01-01T00:00:00Z'}\n`, stderr: '', timedOut: false };
    return { code: args[0] === o.fail ? 1 : 0, stdout: '', stderr: 'no', timedOut: false };
  };
  const updater = new ImageUpdater({ exec, cfg: () => ({ projects: [], home, agentUpdates: o.agentUpdates }), busy: () => o.busy ?? false, log: () => {}, now: () => NOW });
  return { updater, calls, verbs: () => calls.map((c) => c[0]) };
}

test('an image over a week old is built afresh, checked, then takes the name', async () => {
  const { updater, calls, verbs } = setup();
  await updater.tick();
  assert.deepEqual(verbs(), ['image', 'build', 'run', 'tag', 'rmi', 'rmi']);
  const build = calls[1];
  assert.ok(build.includes('--no-cache') && build.includes('--pull'));
  assert.match(build[build.indexOf('-t') + 1], /-next$/);
  assert.deepEqual(calls.at(-1), ['rmi', 'sha256:old']);
  await updater.tick();
  assert.equal(verbs().filter((v) => v === 'build').length, 1, 'not again the same day');
});

test('a failed build or check leaves the image in use', async () => {
  for (const fail of ['build', 'run'] as const) {
    const { updater, calls, verbs } = setup({ fail });
    await updater.tick();
    assert.ok(!verbs().includes('tag'), fail);
    assert.ok(!calls.some((c) => c[0] === 'rmi' && c[1] === 'sha256:old'), fail);
  }
});

test('nothing is built when the image is recent, an agent is running, or it is off', async () => {
  for (const o of [{ created: '2027-01-08T00:00:00Z' }, { busy: true }, { agentUpdates: false }]) {
    const { updater, verbs } = setup(o);
    await updater.tick();
    assert.ok(!verbs().includes('build'), JSON.stringify(o));
  }
});

test('agent_updates: off is read from masna.yml and kept; weekly is the default and not written', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'update-cfg-'));
  fs.writeFileSync(path.join(home, 'masna.yml'), 'agent_updates: off\n');
  const cfg = loadConfig(home);
  assert.equal(cfg.agentUpdates, false);
  saveConfig(cfg);
  assert.match(fs.readFileSync(path.join(home, 'masna.yml'), 'utf8'), /^agent_updates: off$/m);
  cfg.agentUpdates = true;
  saveConfig(cfg);
  assert.doesNotMatch(fs.readFileSync(path.join(home, 'masna.yml'), 'utf8'), /agent_updates/);
});
