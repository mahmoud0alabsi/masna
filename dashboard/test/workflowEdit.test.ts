import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { WorkflowView } from '@api/types.ts';
import { activeSteps, customized, dirty, draftOf, pickPreset, problems, setModel, setSetting, stepAgent, stepModel, summaryLine, summarySteps, workflowPatch, defaultChoices, modelAgent } from '../lib/workflowEdit.ts';

const STD = { buildTasks: true, planApproval: 'always', review: 'single', challenger: null, fixRounds: 2, blockAt: 4, screenshots: true, localCi: false, fixPrComments: false, ciFixRounds: 2, fixOwnPrCi: false, reviewOwnPrs: false, maxReviewLines: null, models: {} } as const;
const view: WorkflowView = {
  preset: 'standard', name: 'Standard', summary: '', customized: [], hash: 'h', settings: { ...STD },
  stages: [], lockedBy: [], lockReason: null, editable: true,
  agents: { runner: 'claude-code', reviewer: 'claude-code' },
  modelChoices: { 'claude-code': [{ id: 'claude-opus-5-5', name: 'Opus 5.5' }], codex: [], opencode: [] },
  presets: [
    { id: 'standard', name: 'Standard', summary: '', settings: { ...STD } },
    { id: 'careful', name: 'Careful', summary: '', settings: { ...STD, review: 'debate', fixRounds: 3, fixPrComments: true, ciFixRounds: 3, localCi: true } },
    { id: 'fast', name: 'Fast', summary: '', settings: { ...STD, planApproval: 'skip-low-risk', fixRounds: 1, blockAt: 5, screenshots: false, ciFixRounds: 1 } },
    { id: 'review-only', name: 'Review only', summary: '', settings: { ...STD, buildTasks: false, review: 'debate', fixRounds: 0, screenshots: false, reviewOwnPrs: true, ciFixRounds: 0 } },
  ],
};

describe('workflow editor: models', () => {
  it('a model change is a change, sent as the whole models mapping, and undoing it is clean again', () => {
    const d = setModel(setModel(draftOf(view), 'plan', 'claude-opus-5-5'), 'default', 'claude-sonnet-5-5');
    assert.equal(dirty(view, d), true);
    assert.deepEqual(customized(view, d), ['models']);
    assert.deepEqual(workflowPatch(view, d), { workflow: { preset: 'standard', reset: true, settings: { models: { plan: 'claude-opus-5-5', default: 'claude-sonnet-5-5' } } } });
    const back = setModel(setModel(d, 'plan', null), 'default', '');
    assert.equal(dirty(view, back), false);
    assert.deepEqual(workflowPatch(view, back), { workflow: { preset: 'standard', reset: true } });
  });

  it('each step runs its own pick, else the default, when its agent can run it', () => {
    const s = setModel(setModel(draftOf(view), 'plan', 'claude-opus-5-5'), 'default', 'claude-sonnet-5-5').settings;
    assert.equal(stepModel(s, 'plan', 'claude-code'), 'claude-opus-5-5');
    assert.equal(stepModel(s, 'build', 'claude-code'), 'claude-sonnet-5-5');
    assert.equal(stepModel(s, 'challenge', 'codex'), null);
    const careful = pickPreset(view, 'careful').settings;
    assert.equal(stepAgent(view, careful, 'challenge'), 'codex', 'the other one from the reviewer');
    assert.equal(stepAgent(view, { ...careful, challenger: 'claude-code' }, 'challenge'), 'claude-code');
  });

  it('refuses a model the step\'s agent cannot run', () => {
    const d = setModel(pickPreset(view, 'careful'), 'challenge', 'claude-opus-5-5');
    assert.deepEqual(problems(d.settings, view), ['Challenge the review runs on Codex, which cannot run claude-opus-5-5.']);
    assert.deepEqual(problems(setSetting(d, 'challenger', 'claude-code').settings, view), []);
  });

  it('lists only the agent steps the workflow runs', () => {
    assert.deepEqual(activeSteps(view.settings), ['plan', 'build', 'review', 'fix', 'ci_fix', 'conflict']);
    assert.deepEqual(activeSteps(pickPreset(view, 'review-only').settings), ['review', 'challenge']);
  });
});

describe('workflow editor', () => {
  it('starts clean, and a preset with a change on top is customized and sends only that change', () => {
    const d0 = draftOf(view);
    assert.equal(dirty(view, d0), false);
    const d = setSetting(pickPreset(view, 'careful'), 'fixRounds', 4);
    assert.equal(dirty(view, d), true);
    assert.deepEqual(customized(view, d), ['fixRounds']);
    assert.deepEqual(workflowPatch(view, d), { workflow: { preset: 'careful', reset: true, settings: { fixRounds: 4 } } });
    assert.deepEqual(workflowPatch(view, pickPreset(view, 'fast')), { workflow: { preset: 'fast', reset: true } });
  });

  it('picking a preset drops changes made on top of the old one', () => {
    const d = pickPreset(view, 'fast');
    assert.deepEqual(customized(view, setSetting(d, 'fixRounds', 1)), []);
    assert.deepEqual(pickPreset(view, 'standard').settings, view.settings);
  });

  it('says what a task goes through', () => {
    assert.equal(summaryLine(view.settings), 'plan → you approve → build → visual check → one reviewer, P4 and up block → up to 2 fix rounds → pull request → up to 2 CI fix rounds → the gate');
    assert.match(summaryLine(pickPreset(view, 'fast').settings), /low-risk plans start on their own.*P5 block → up to 1 fix round → pull request/);
    assert.match(summaryLine(pickPreset(view, 'review-only').settings), /No tasks are built/);
    assert.deepEqual(summarySteps(pickPreset(view, 'review-only').settings), []);
    assert.equal(summarySteps(view.settings)[0], 'plan');
    assert.equal(summarySteps(view.settings).at(-1), 'the gate');
    assert.ok(summarySteps(view.settings).includes('up to 2 CI fix rounds'));
    assert.deepEqual(problems({ ...view.settings, buildTasks: false, reviewOwnPrs: true, ciFixRounds: 1 }), ['Fixing failing CI needs building tasks on, or fixing CI on your PRs: set it to 0.']);
  });

  it('catches settings the engine would refuse', () => {
    assert.deepEqual(problems(view.settings), []);
    assert.match(problems({ ...view.settings, review: 'off' })[0], /Fix rounds need review/);
    assert.match(problems({ ...view.settings, buildTasks: false })[0], /does nothing/);
  });
});

describe('workflow editor: OpenCode', () => {
  const oc = { ...view, agents: { runner: 'opencode', reviewer: 'claude-code' }, modelChoices: { 'claude-code': [{ id: 'claude-opus-5-5', name: 'Opus 5.5' }], codex: [], opencode: [{ id: 'opencode-go/kimi-k3', name: 'Kimi K3 (Go)' }] } } as typeof view;
  const s = { ...STD, models: {} } as Parameters<typeof defaultChoices>[1];

  it('gives OpenCode every provider/model name, and the challenger a different agent from the reviewer', () => {
    assert.equal(modelAgent('opencode/claude-sonnet-5-5'), 'opencode');
    assert.equal(stepAgent(oc, s, 'build'), 'opencode');
    assert.equal(stepAgent({ agents: { runner: 'claude-code', reviewer: 'opencode' } } as typeof view, s, 'challenge'), 'claude-code');
    assert.deepEqual(problems({ ...s, models: { build: 'gpt-5-codex' } }, oc), ['Build runs on OpenCode, which cannot run gpt-5-codex.']);
  });

  it('offers a default model from every agent the workflow uses', () => {
    assert.deepEqual(defaultChoices(oc, s).map((c) => c.id), ['opencode-go/kimi-k3', 'claude-opus-5-5']);
    assert.deepEqual(defaultChoices(view, s).map((c) => c.id), ['claude-opus-5-5']);
  });
});
