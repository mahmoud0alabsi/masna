import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyConfigPatch } from '../src/api/config-edit.ts';
import { applyWorkflowFlags } from '../src/cli-tasks.ts';
import { modelMismatches, validateProject } from '../src/config.ts';
import { mainModel } from '../src/agents/runner.ts';
import { modelAgent, modelFor, parseWorkflow, resolveWorkflow, serializeWorkflow } from '../src/workflow/workflow.ts';
import { project } from './helpers.ts';

describe('models per agent step', () => {
  it('tells Claude models from Codex models', () => {
    for (const m of ['claude-opus-5-5', 'claude-sonnet-5-5', 'opus', 'sonnet', 'haiku', 'fable', 'opus[1m]']) assert.equal(modelAgent(m), 'claude-code', m);
    for (const m of ['gpt-5-codex', 'o4-mini']) assert.equal(modelAgent(m), 'codex', m);
  });

  it('picks the step\'s model, then the default, and only one the agent can run', () => {
    const models = { default: 'claude-sonnet-5-5', plan: 'claude-opus-5-5', challenge: 'gpt-5-codex' };
    assert.equal(modelFor(models, 'plan', 'claude-code'), 'claude-opus-5-5');
    assert.equal(modelFor(models, 'build', 'claude-code'), 'claude-sonnet-5-5');
    assert.equal(modelFor(models, 'challenge', 'codex'), 'gpt-5-codex');
    assert.equal(modelFor(models, 'challenge', 'claude-code'), 'claude-sonnet-5-5', 'when Codex cannot run, the stand-in uses the default');
    assert.equal(modelFor(models, 'build', 'codex'), null, 'a Claude default never reaches Codex');
    assert.equal(modelFor({}, 'plan', 'claude-code'), null);
    assert.equal(modelFor(undefined, 'plan', 'claude-code'), null);
  });

  it('reads and writes models in masna.yml, and counts them as a change from the preset', () => {
    const w = parseWorkflow({ preset: 'careful', models: { default: 'claude-sonnet-5-5', ci_fix: 'claude-haiku-5-5', review: '' } })!;
    assert.deepEqual(w.overrides, { models: { default: 'claude-sonnet-5-5', ci_fix: 'claude-haiku-5-5' } });
    assert.deepEqual(serializeWorkflow(w), { preset: 'careful', models: { default: 'claude-sonnet-5-5', ci_fix: 'claude-haiku-5-5' } });
    const r = resolveWorkflow(w);
    assert.deepEqual(r.customized, ['models']);
    assert.notEqual(r.hash, resolveWorkflow({ preset: 'careful', overrides: {} }).hash);
    assert.deepEqual(parseWorkflow({ preset: 'careful', models: {} }), { preset: 'careful', overrides: {} }, 'no models is no change');
    assert.throws(() => parseWorkflow({ models: { deploy: 'claude-opus-5-5' } }), /models\.deploy is not an agent step/);
    assert.throws(() => parseWorkflow({ models: { plan: '--dangerous' } }), /models\.plan must be a model name/);
    assert.throws(() => parseWorkflow({ models: { plan: 5 } }), /models\.plan must be a model name/);
    assert.throws(() => parseWorkflow({ models: 'opus' }), /models must map a step/);
  });

  it('keeps the hash of a workflow without models as it was', () => {
    // The hash Standard had before models existed: runs before and after compare like with like.
    assert.equal(resolveWorkflow(undefined).hash, resolveWorkflow({ preset: 'standard', overrides: { models: {} } }).hash);
  });

  it('refuses a model the step\'s agent cannot run', () => {
    const p = project('web', { workflow: { preset: 'careful', overrides: { models: { plan: 'gpt-5-codex', challenge: 'gpt-5-codex', default: 'claude-opus-5-5' } } } });
    assert.deepEqual(modelMismatches(p), ['workflow models.plan is gpt-5-codex, which Claude Code (the agent on that step) cannot run']);
    assert.throws(() => validateProject(p), /models\.plan is gpt-5-codex/);
    const codexReviewer = project('web', { agent: { reviewer: 'codex' } as any, workflow: { preset: 'standard', overrides: { models: { review: 'gpt-5-codex' } } } });
    assert.deepEqual(modelMismatches(codexReviewer), []);
  });

  it('sets, changes and clears models from the dashboard', () => {
    const p = project('web');
    const a = applyConfigPatch(p, { workflow: { preset: 'standard', settings: { models: { plan: 'claude-opus-5-5' } } } });
    assert.ok(!('error' in a));
    assert.deepEqual(a.next.workflow, { preset: 'standard', overrides: { models: { plan: 'claude-opus-5-5' } } });
    const b = applyConfigPatch(a.next, { workflow: { settings: { models: null } } });
    assert.ok(!('error' in b));
    assert.equal(b.next.workflow, undefined, 'back to plain Standard');
    const bad = applyConfigPatch(p, { workflow: { settings: { models: { plan: 'gpt-5-codex' } } } });
    assert.match((bad as { error: string }).error, /cannot run/);
  });

  it('sets models from the command line, one step at a time', () => {
    let p = applyWorkflowFlags(project('web'), { model: ['plan=claude-opus-5-5', 'default=claude-sonnet-5-5'] });
    assert.deepEqual(p.workflow?.overrides.models, { plan: 'claude-opus-5-5', default: 'claude-sonnet-5-5' });
    p = applyWorkflowFlags(p, { model: ['plan=preset'] });
    assert.deepEqual(p.workflow?.overrides.models, { default: 'claude-sonnet-5-5' });
    assert.throws(() => applyWorkflowFlags(p, { model: ['opus'] }), /STEP=MODEL/);
  });

  it('names the model that did most of a run', () => {
    assert.equal(mainModel({ 'claude-haiku-5-5': { costUSD: 0.001 }, 'claude-sonnet-5-5': { costUSD: 0.2 } }), 'claude-sonnet-5-5');
    assert.equal(mainModel(undefined), undefined);
  });
});
