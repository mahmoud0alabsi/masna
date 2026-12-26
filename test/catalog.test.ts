// The model lists the tools in the agent image report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ModelCatalog, claudeName, mergeChoices, parseClaude, parseCodex } from '../src/agents/catalog.ts';
import type { Exec } from '../src/agents/runner.ts';
import { MODEL_CHOICES } from '../src/workflow/workflow.ts';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// Shapes as Claude Code 2.1.358 and codex app-server 0.180.0 print them.
const CLAUDE = JSON.stringify({ type: 'control_response', response: { response: { models: [
  { value: 'default', resolvedModel: 'claude-opus-5-7', supportedEffortLevels: EFFORTS },
  { value: 'opus', resolvedModel: 'claude-opus-5-7', supportedEffortLevels: EFFORTS },
  { value: 'sonnet', resolvedModel: 'claude-sonnet-5-6', supportedEffortLevels: ['low', 'high'] },
] } } });
const CODEX = [
  { id: 1, result: {} },
  { id: 2, result: { data: [{ model: 'gpt-6.3-astra', displayName: 'GPT-6.3-Astra', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'ultra' }] }, { model: 'secret', hidden: true }] } },
].map((m) => JSON.stringify(m)).join('\n');

test('reads what each tool prints, and nothing from noise', () => {
  const c = parseClaude(`warning\n${CLAUDE}\n`);
  assert.deepEqual(c['claude-code'].map((m) => [m.id, m.name]), [['claude-opus-5-7', 'Opus 5.7'], ['claude-sonnet-5-6', 'Sonnet 5.6']]);
  assert.deepEqual(c.aliases.sonnet, ['low', 'high']);
  assert.deepEqual(parseCodex(CODEX), [{ id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', efforts: ['low', 'ultra'] }]);
  assert.deepEqual(parseClaude('not json')['claude-code'], []);
  assert.deepEqual(parseCodex(''), []);
  assert.equal(claudeName('claude-haiku-6'), 'Haiku 6');
});

test('a model the written list lacks comes first, and nothing written is lost', () => {
  const found = { ...parseClaude(CLAUDE), codex: parseCodex(CODEX) };
  const merged = mergeChoices(MODEL_CHOICES, found);
  assert.equal(merged['claude-code'][0].id, 'claude-opus-5-7');
  for (const m of MODEL_CHOICES['claude-code']) assert.ok(merged['claude-code'].some((x) => x.id === m.id), m.id);
  assert.deepEqual(merged['claude-code'].find((m) => m.id === 'claude-sonnet-5-6')!.efforts, ['low', 'high']);
  assert.equal(merged.codex.length, 1);
  assert.deepEqual(mergeChoices(MODEL_CHOICES, null), MODEL_CHOICES);
});

test('asks an image once, with no network and no sign-in, and again when it changes', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
  let imageId = 'sha256:1';
  const runs: string[][] = [];
  const exec: Exec = async (_cmd, args, opts) => {
    if (args[0] === 'image') return { code: 0, stdout: `${imageId}\n`, stderr: '', timedOut: false };
    runs.push(args);
    assert.deepEqual(opts?.env, {});
    return { code: 0, stdout: args.includes('claude') ? CLAUDE : CODEX, stderr: '', timedOut: false };
  };
  const catalog = new ModelCatalog(exec, home);
  assert.equal(catalog.get('img'), null);
  await catalog.pending;
  assert.equal(runs.length, 2);
  for (const r of runs) assert.equal(r[r.indexOf('--network') + 1], 'none');
  assert.equal(catalog.get('img')!['claude-code'][0].id, 'claude-opus-5-7');
  await catalog.refresh('img');
  assert.equal(runs.length, 2);
  imageId = 'sha256:2';
  await catalog.refresh('img');
  assert.equal(runs.length, 4);
  fs.rmSync(home, { recursive: true, force: true });
});
