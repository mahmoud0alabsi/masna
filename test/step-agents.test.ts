import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { agentFor, projectCredentials, stepSetup, validateProject, workflowOf } from '../src/config.ts';
import { modelFor } from '../src/workflow/workflow.ts';
import { project } from './helpers.ts';

const web = (models: Record<string, string>, agent?: object, preset = 'standard') =>
  project('web', { pipeline: true, ...(agent ? { agent: agent as any } : {}), workflow: { preset: preset as any, overrides: { models } } });
const at = (p: ReturnType<typeof web>, step: Parameters<typeof stepSetup>[2]) => {
  const s = stepSetup(p, workflowOf(p).settings, step);
  return [s.kind, s.model, s.credentialEnv];
};
const CLAUDE = 'CLAUDE_CODE_OAUTH_TOKEN';

describe('the model picked for a step picks its agent', () => {
  it('runs each step on the agent that owns its model', () => {
    const p = web({ build: 'opencode/big-pickle', review: 'claude-opus-5-5', plan: 'gpt-5-codex' });
    validateProject(p);
    assert.deepEqual(at(p, 'build'), ['opencode', 'opencode/big-pickle', 'OPENCODE_API_KEY']);
    assert.deepEqual(at(p, 'review'), ['claude-code', 'claude-opus-5-5', CLAUDE]);
    assert.deepEqual(at(p, 'plan'), ['codex', 'gpt-5-codex', 'OPENAI_API_KEY']);
    assert.deepEqual(at(p, 'fix'), ['claude-code', null, CLAUDE], 'unset steps keep the project\'s agent');
  });

  it('can pick an agent without a model: its own default', () => {
    const p = web({ default: 'claude-sonnet-5-5', build: 'codex' });
    assert.deepEqual(at(p, 'build'), ['codex', null, 'OPENAI_API_KEY']);
    assert.equal(modelFor({ default: 'codex' }, 'plan', 'codex'), null, 'an agent\'s name is never passed as a model');
  });

  it('applies the default to every step left alone, review included', () => {
    const p = web({ default: 'opencode/big-pickle' });
    for (const step of ['plan', 'build', 'review', 'fix', 'ci_fix', 'conflict'] as const) assert.equal(at(p, step)[0], 'opencode', step);
    assert.equal(at(p, 'challenge')[0], 'claude-code', 'the challenger stays a different agent from the reviewer');
  });

  it('keeps a reviewer that masna.yml names apart from the builder', () => {
    const p = web({ default: 'claude-sonnet-5-5' }, { reviewer: 'codex', reviewerCredentialEnv: 'MY_OPENAI' });
    assert.deepEqual(at(p, 'review'), ['codex', null, 'MY_OPENAI']);
    assert.deepEqual(at(p, 'build'), ['claude-code', 'claude-sonnet-5-5', CLAUDE]);
    assert.deepEqual(at(web({ review: 'claude-opus-5-5' }, { reviewer: 'codex' }), 'review')[0], 'claude-code', 'a pick for the step wins');
  });

  it('keeps the project\'s own credential for the agent it was named for', () => {
    const p = web({ plan: 'claude-opus-5-5', build: 'opencode/big-pickle' }, { credentialEnv: 'ANTHROPIC_API_KEY' });
    assert.equal(at(p, 'plan')[2], 'ANTHROPIC_API_KEY');
    assert.equal(at(p, 'build')[2], 'OPENCODE_API_KEY');
    assert.deepEqual(agentFor(p, 'build', 'opencode'), { kind: 'opencode', credentialEnv: 'OPENCODE_API_KEY' });
  });

  it('asks for the credentials of the agents the steps run on', () => {
    assert.deepEqual(projectCredentials(web({})), [CLAUDE]);
    assert.deepEqual(projectCredentials(web({ default: 'opencode-go/kimi-k3' })), ['OPENCODE_API_KEY']);
    assert.deepEqual(projectCredentials(web({ build: 'gpt-5-codex' })).sort(), [CLAUDE, 'OPENAI_API_KEY']);
  });
});
