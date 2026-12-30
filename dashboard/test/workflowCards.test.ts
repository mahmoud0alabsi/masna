import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { WorkflowView } from '@api/types.ts';
import { presetChip, tierRules, whoDoesEachStep, type TierRecord } from '../lib/workflowCards.ts';

const rec = (tier: string, settled: number, o: Partial<TierRecord> = {}): TierRecord => ({ tier, settled, objections: 0, reverts: 0, graduates: false, ...o });

describe('what needs you: the gate\'s rule for each risk tier', () => {
  it('the real case: low is switched on, medium is on its way, high is always yours', () => {
    const rules = tierRules({ mode: 'enforce', tiersOn: ['low'], killed: false }, [rec('low', 5), rec('medium', 12)]);
    assert.deepEqual(rules[0], { tier: 'low', progress: 17, title: 'Merges without you', text: 'Switched on. 5 of 30 clean merges recorded so far.' });
    assert.deepEqual(rules[1], { tier: 'medium', progress: 40, title: 'You merge, for now', text: '12 of 30 merged untouched: on its way to merging without you.' });
    assert.equal(rules[2].title, 'Always you');
    assert.equal(rules[2].progress, undefined);
  });

  it('a project that only observes merges nothing on its own, whatever is switched on', () => {
    const [low] = tierRules({ mode: 'observe', tiersOn: ['low'], killed: false }, [rec('low', 31, { graduates: true })]);
    assert.equal(low.title, 'You merge');
    assert.match(low.text, /only reports/);
    assert.equal(low.progress, 100);
  });

  it('stopped auto-merging, a tier that is ready, and one with trouble on record each say so', () => {
    assert.equal(tierRules({ mode: 'enforce', tiersOn: ['low'], killed: true }, [rec('low', 5)])[0].title, 'You merge, while auto-merging is stopped');
    const ready = tierRules({ mode: 'enforce', tiersOn: [], killed: false }, [rec('low', 30, { graduates: true })])[0];
    assert.deepEqual([ready.title, ready.text], ['You merge, though it is ready', '30 clean merges recorded. You can switch it on in Settings.']);
    const trouble = tierRules({ mode: 'enforce', tiersOn: [], killed: false }, [rec('medium', 12, { objections: 1, reverts: 2 })])[1];
    assert.deepEqual([trouble.title, trouble.text], ['You merge', '12 of 30 merged untouched, with 1 change request and 2 reverts on record.']);
  });

  it('before the record has loaded it claims no numbers and draws no bar', () => {
    const [low, medium] = tierRules({ mode: 'enforce', tiersOn: ['low'], killed: false }, null);
    assert.deepEqual([low.text, low.progress], ['Switched on.', undefined]);
    assert.deepEqual([medium.text, medium.progress], ['Not switched on.', undefined]);
  });

  it('a tier with nothing on record counts as 0 of 30', () => {
    assert.equal(tierRules({ mode: 'enforce', tiersOn: [], killed: false }, [])[0].text, '0 of 30 merged untouched: on its way to merging without you.');
  });
});

describe('the preset chip', () => {
  it('names the preset and how many settings were changed on top of it', () => {
    assert.equal(presetChip({ name: 'Careful', customized: ['planApproval', 'fixOwnPrCi', 'models', 'specialists'] }), 'Preset: Careful, with 4 changes');
    assert.equal(presetChip({ name: 'Standard', customized: ['models'] }), 'Preset: Standard, with 1 change');
    assert.equal(presetChip({ name: 'Fast', customized: [] }), 'Preset: Fast');
  });
});

describe('who does each step', () => {
  const view = {
    agents: { runner: 'opencode', reviewer: 'claude-code' },
    modelChoices: {
      'claude-code': [{ id: 'claude-opus-5-5', name: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5' }],
      codex: [],
      opencode: [{ id: 'opencode/deepseek-v4.1-flash-free', name: 'DeepSeek V4.1 Flash' }],
    },
  } as Pick<WorkflowView, 'agents' | 'modelChoices'>;
  const base = {
    buildTasks: true, review: 'debate', challenger: null, testFirst: 'off', fixRounds: 3, fixPrComments: true, ciFixRounds: 3, fixOwnPrCi: true, reviewOwnPrs: false,
    models: { default: 'opencode/deepseek-v4.1-flash-free', plan: 'claude-opus-5-5', build: 'opencode/deepseek-v4.1-flash-free', review: 'claude-sonnet-5-5', challenge: 'claude-opus-5-5' },
    specialists: { high: ['security', 'edge-cases', 'simplicity', 'tests'] },
  } as unknown as WorkflowView['settings'];

  it('the real case: build and fix share a model and a row; review says its specialists', () => {
    assert.deepEqual(whoDoesEachStep(view, base), [
      { label: 'Plan', who: 'Opus 5.5' },
      { label: 'Build, fix', who: 'DeepSeek V4.1 Flash' },
      { label: 'Review', who: 'Sonnet 5.5, 4 specialists on high risk' },
      { label: 'Challenge', who: 'Opus 5.5' },
    ]);
  });

  it('review names the specialists\u2019 model when they have their own', () => {
    const s = { ...base, models: { ...base.models, specialists: 'claude-haiku-5-5' } } as WorkflowView['settings'];
    assert.equal(whoDoesEachStep(view, s).find((r) => r.label === 'Review')!.who, 'Sonnet 5.5, 4 specialists on high risk (on Haiku 5.5)');
  });

  it('a separate test writer gets its row, joined to the build when the model is the same', () => {
    const rows = whoDoesEachStep(view, { ...base, testFirst: 'separate' } as WorkflowView['settings']);
    assert.deepEqual(rows[1], { label: 'Write tests, build, fix', who: 'DeepSeek V4.1 Flash' });
  });

  it('steps that are off are left out; a step with no model picked names the agent', () => {
    const s = { ...base, review: 'single', fixPrComments: false, ciFixRounds: 0, models: {}, specialists: { high: ['security'], medium: ['tests', 'ux'] } } as unknown as WorkflowView['settings'];
    assert.deepEqual(whoDoesEachStep(view, s), [
      { label: 'Plan, build, fix', who: 'OpenCode, its default model' },
      { label: 'Review', who: 'Claude Code, its default model, 1 specialist on high risk, 2 on medium risk' },
    ]);
  });

  it('a model the list does not know is shown without its provider', () => {
    const s = { ...base, models: { ...base.models, plan: 'openrouter/some-model' } } as WorkflowView['settings'];
    assert.equal(whoDoesEachStep(view, s)[0].who, 'some-model');
  });
});
