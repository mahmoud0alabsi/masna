// The model lists the tools in the agent image report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ModelCatalog, claudeName, codexDefault, mergeChoices, parseApplied, parseClaude, parseCodex } from '../src/agents/catalog.ts';
import type { Exec } from '../src/agents/runner.ts';
import { MODEL_CHOICES } from '../src/workflow/workflow.ts';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// Shapes as Claude Code 2.1.358 and codex app-server 0.180.0 print them.
const control = (request_id: string, response: unknown) => JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id, response } });
const settings = (model: string, effort: string) => control('settings', { applied: { model, effort } });
const CLAUDE = [
  control('models', { models: [
    { value: 'default', resolvedModel: 'claude-opus-5-7[1m]', supportedEffortLevels: EFFORTS },
    { value: 'opus', resolvedModel: 'claude-opus-5-7', supportedEffortLevels: EFFORTS },
    { value: 'sonnet', resolvedModel: 'claude-sonnet-5-6', supportedEffortLevels: ['low', 'high'] },
  ] }),
  settings('claude-opus-5-7[1m]', 'medium'),
].join('\n');
const EACH = [settings('claude-opus-5-7', 'medium'), settings('claude-sonnet-5-6', 'low'), settings('claude-opus-5-5', 'high')].join('\n');
const CODEX = [
  { id: 1, result: {} },
  { id: 2, result: { data: [{ model: 'gpt-6.3-astra', displayName: 'GPT-6.3-Astra', isDefault: true, defaultReasoningEffort: 'low', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'ultra' }] }, { model: 'secret', hidden: true }] } },
].map((m) => JSON.stringify(m)).join('\n');

test('reads what each tool prints, and nothing from noise', () => {
  const claude = parseClaude(`warning\n${CLAUDE}\n`);
  assert.deepEqual(claude.map((m) => [m.id, m.name]), [['claude-opus-5-7', 'Opus 5.7'], ['claude-sonnet-5-6', 'Sonnet 5.6']]);
  assert.deepEqual(parseApplied(CLAUDE), [{ model: 'claude-opus-5-7', effort: 'medium' }]);
  assert.deepEqual(parseCodex(CODEX), [{ id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', efforts: ['low', 'ultra'], defaultEffort: 'low' }]);
  assert.deepEqual(codexDefault(CODEX), { model: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', effort: 'low' });
  assert.deepEqual(parseClaude('not json'), []);
  assert.deepEqual(parseApplied(''), []);
  assert.deepEqual(parseCodex(''), []);
  assert.equal(claudeName('claude-haiku-6'), 'Haiku 6');
});

test('a model the written list lacks comes first, and nothing written is lost', () => {
  const found = { 'claude-code': parseClaude(CLAUDE), codex: parseCodex(CODEX), defaults: {} };
  const merged = mergeChoices(MODEL_CHOICES, found);
  assert.equal(merged['claude-code'][0].id, 'claude-opus-5-7');
  for (const m of MODEL_CHOICES['claude-code']) assert.ok(merged['claude-code'].some((x) => x.id === m.id), m.id);
  assert.deepEqual(merged['claude-code'].find((m) => m.id === 'claude-sonnet-5-6')!.efforts, ['low', 'high']);
  assert.equal(merged.codex.length, 1);
  assert.deepEqual(mergeChoices(MODEL_CHOICES, null), MODEL_CHOICES);
});

const stub = (runs: { args: string[]; env: Record<string, string> }[], image: () => string): Exec => async (_cmd, args, opts) => {
  if (args[0] === 'image') return { code: 0, stdout: `${image()}\n`, stderr: '', timedOut: false };
  runs.push({ args, env: opts?.env ?? {} });
  const script = args.join(' ');
  return { code: 0, stdout: script.includes('app-server') ? CODEX : script.includes('for m in') ? EACH : CLAUDE, stderr: '', timedOut: false };
};

test('asks signed in as a run would be, learns the defaults, and asks again when the image or sign-in changes', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
  let imageId = 'sha256:1';
  const runs: { args: string[]; env: Record<string, string> }[] = [];
  const catalog = new ModelCatalog(stub(runs, () => imageId), home, () => {}, ['claude-opus-5-5', 'bad; rm']);
  const signIns = { claude: { CLAUDE_CODE_OAUTH_TOKEN: 't' }, codex: {} };
  const network = (r: { args: string[] }) => r.args[r.args.indexOf('--network') + 1];
  assert.equal(catalog.get('img', signIns), null);
  await catalog.pending;
  assert.equal(runs.length, 3);
  assert.deepEqual(runs.map(network), ['bridge', 'bridge', 'none']);
  assert.deepEqual(runs[2].env, {});
  assert.ok(!runs[0].args.join(' ').includes('CLAUDE_CODE_OAUTH_TOKEN=t'), 'the token is not on the command line');
  assert.ok(runs[1].args.includes('claude-opus-5-5') && !runs[1].args.includes('bad; rm'));
  const found = catalog.get('img', signIns)!;
  assert.deepEqual(found.defaults['claude-code'], { model: 'claude-opus-5-7', name: 'Opus 5.7', effort: 'medium' });
  assert.equal(found['claude-code'].find((m) => m.id === 'claude-sonnet-5-6')!.defaultEffort, 'low');
  assert.equal(found['claude-code'].find((m) => m.id === 'claude-opus-5-5')!.defaultEffort, 'high');
  await catalog.refresh('img', signIns);
  assert.equal(runs.length, 3);
  imageId = 'sha256:2';
  await catalog.refresh('img', signIns);
  assert.equal(runs.length, 6);
  await catalog.refresh('img', { claude: {}, codex: {} });
  assert.equal(runs.length, 9);
  assert.equal(network(runs[6]), 'none');
  fs.rmSync(home, { recursive: true, force: true });
});
