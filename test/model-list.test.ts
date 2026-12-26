// The model lists are written by hand, in more than one place: this keeps them together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { agentDockerfile } from '../src/agents/stacks.ts';
import { DEFAULT_PRICES } from '../src/cost/spend.ts';
import { MODEL_CHOICES, modelAgent } from '../src/workflow/workflow.ts';

const ids = MODEL_CHOICES['claude-code'].map((m) => m.id);

test('the Claude models on offer include the 5.6 ones', () => {
  assert.ok(ids.includes('claude-opus-5-6'));
  assert.ok(ids.includes('claude-sonnet-5-6'));
});

test('every Claude model on offer has a price and a name in Spend', () => {
  // The dashboard's own list of names; the engine does not import it, so it is read as text.
  const labels = fs.readFileSync(new URL('../dashboard/lib/format.ts', import.meta.url), 'utf8');
  for (const { id, name } of MODEL_CHOICES['claude-code'].filter((m) => m.id.startsWith('claude-'))) {
    assert.ok(DEFAULT_PRICES[id], `no price for ${id}`);
    assert.ok(labels.includes(`'${id}': '${name}'`), `dashboard/lib/format.ts has no name for ${id}`);
  }
});

test('the agents image asks for a Claude Code that knows the 5.6 models', () => {
  assert.match(agentDockerfile({ stack: 'node' }), /'@anthropic-ai\/claude-code@>=2\.1\.354'/);
});

test('"Latest" choices are Claude Code\'s own aliases, so a new model needs no change here', () => {
  for (const [id, name] of [['opus', 'Latest Opus'], ['sonnet', 'Latest Sonnet'], ['haiku', 'Latest Haiku'], ['fable', 'Latest Fable']]) {
    assert.equal(MODEL_CHOICES['claude-code'].find((m) => m.id === id)?.name, name);
    assert.equal(modelAgent(id), 'claude-code');
  }
});
