// How hard a step's model thinks: stored like the models, passed to the agent's own flag.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ClaudeCodeRunner, CodexRunner, Sandbox, type Exec } from '../src/agents/runner.ts';
import { stepSetup } from '../src/config.ts';
import { effortFor, parseWorkflow, resolveWorkflow, serializeWorkflow, workflowHash, PRESET_SETTINGS } from '../src/workflow/workflow.ts';

test('a step takes its own effort, else the default when its agent has that level', () => {
  assert.equal(effortFor({ default: 'low', plan: 'max' }, 'plan', 'claude-code'), 'max');
  assert.equal(effortFor({ default: 'low' }, 'build', 'codex'), 'low');
  assert.equal(effortFor({ default: 'max' }, 'build', 'codex'), null);
  assert.equal(effortFor({ plan: 'high' }, 'plan', 'opencode'), null);
  assert.equal(effortFor({}, 'plan', 'claude-code'), null);
});

test('efforts are read from masna.yml, written back, and leave an untouched workflow as it was', () => {
  const w = parseWorkflow({ efforts: { plan: 'high', review: '' } })!;
  assert.deepEqual(w.overrides, { efforts: { plan: 'high' } });
  assert.deepEqual(serializeWorkflow(w), { preset: 'standard', efforts: { plan: 'high' } });
  assert.throws(() => parseWorkflow({ efforts: { deploy: 'high' } }), /efforts\.deploy is not an agent step/);
  assert.throws(() => parseWorkflow({ efforts: { plan: 'high; rm' } }), /efforts\.plan must be a level/);
  const { efforts: _none, ...before } = PRESET_SETTINGS.standard;
  assert.equal(resolveWorkflow(undefined).hash, workflowHash('standard', { ...before, efforts: {} }));
  assert.equal(stepSetup({}, resolveWorkflow(w).settings, 'plan').effort, 'high');
  assert.equal(stepSetup({}, resolveWorkflow(w).settings, 'build').effort, null);
});

test('each agent gets the effort in its own words, and nothing when none is picked', async () => {
  const commands: string[][] = [];
  const exec: Exec = async (_cmd, args) => {
    if (args[0] === 'run') commands.push(args);
    return { code: 0, stdout: '{"type":"result","result":"ok"}', stderr: '', timedOut: false };
  };
  const o = { role: 'plan' as const, prompt: 'p', workdir: '/tmp/x', timeoutMs: 1000, readOnly: true };
  const claude = new ClaudeCodeRunner(new Sandbox(exec, 'img'), 'K', {});
  await claude.run({ ...o, effort: 'high' });
  await claude.run(o);
  await new CodexRunner(new Sandbox(exec, 'img'), 'K', {}).run({ ...o, effort: 'low' });
  assert.match(commands[0].join(' '), / --effort high /);
  assert.ok(!commands[1].includes('--effort'));
  assert.match(commands[2].join(' '), / -c model_reasoning_effort="low" /);
});
