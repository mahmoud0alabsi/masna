import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { WorkflowView } from '@api/types.ts';
import { activeSteps, customized, dirty, draftOf, pickPreset, problems, setModel, setSetting, stepAgent, stepModel, summaryLine, summarySteps, workflowPatch, modelAgent, listedProviders, modelGroups, pickProvider, typedModelProblem } from '../lib/workflowEdit.ts';

const STD = { buildTasks: true, planApproval: 'always', review: 'single', challenger: null, fixRounds: 2, blockAt: 4, screenshots: true, localCi: false, fixPrComments: false, ciFixRounds: 2, fixOwnPrCi: false, reviewOwnPrs: false, maxReviewLines: null, models: {} } as const;
const view: WorkflowView = {
  preset: 'standard', name: 'Standard', summary: '', customized: [], hash: 'h', settings: { ...STD },
  stages: [], lockedBy: [], lockReason: null, editable: true,
  agents: { runner: 'claude-code', reviewer: 'claude-code' },
  modelChoices: { 'claude-code': [{ id: 'claude-opus-5-5', name: 'Opus 5.5' }], codex: [], opencode: [] },
  providers: { 'claude-code': { ready: true, env: 'CLAUDE_CODE_OAUTH_TOKEN' }, codex: { ready: false, env: 'OPENAI_API_KEY' }, opencode: { ready: false, env: 'OPENCODE_API_KEY' } },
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

  it('the model picked for a step picks its agent, else the default does', () => {
    const s = setModel(setModel(draftOf(view), 'plan', 'claude-opus-5-5'), 'default', 'opencode/big-pickle').settings;
    assert.deepEqual([stepAgent(view, s, 'plan'), stepModel(s, 'plan', 'claude-code')], ['claude-code', 'claude-opus-5-5']);
    assert.deepEqual([stepAgent(view, s, 'build'), stepModel(s, 'build', 'opencode')], ['opencode', 'opencode/big-pickle']);
    assert.equal(stepAgent(view, s, 'review'), 'opencode', 'the default applies to review too');
    assert.equal(stepAgent(view, s, 'challenge'), 'claude-code', 'a different agent from the reviewer');
    const bare = setModel(draftOf(view), 'build', 'codex').settings;
    assert.deepEqual([stepAgent(view, bare, 'build'), stepModel(bare, 'build', 'codex')], ['codex', null]);
    const careful = pickPreset(view, 'careful').settings;
    assert.equal(stepAgent(view, careful, 'challenge'), 'codex', 'the other one from the reviewer');
    assert.equal(stepAgent(view, { ...careful, challenger: 'opencode' }, 'challenge'), 'opencode');
    const pinned = { ...view, agents: { runner: 'claude-code', reviewer: 'codex' } } as typeof view;
    assert.equal(stepAgent(pinned, s, 'review'), 'codex', 'a reviewer named in masna.yml is kept');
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

describe('workflow editor: providers', () => {
  const choices = [{ id: 'opencode-go/kimi-k3', name: 'Kimi K3' }, { id: 'opencode/claude-sonnet-5-5', name: 'Sonnet 5.5' }, { id: 'opencode/big-pickle', name: 'Big Pickle' }];
  const v = { ...view, modelChoices: { ...view.modelChoices, opencode: choices } };

  it('lists the providers that are set up, OpenCode always, and any already picked', () => {
    assert.deepEqual(listedProviders(view, view.settings), ['claude-code', 'opencode']);
    assert.deepEqual(listedProviders(view, { ...view.settings, models: { build: 'gpt-5-codex' } }), ['claude-code', 'codex', 'opencode']);
  });

  it('groups OpenCode models by what they cost, and locks the paid ones without a key', () => {
    assert.deepEqual(modelGroups(v, 'opencode').map((g) => [g.label, g.locked, g.models.map((m) => m.id)]), [
      ['Free, no key needed', false, ['opencode/big-pickle']],
      ['Go subscription, needs OPENCODE_API_KEY', true, ['opencode-go/kimi-k3']],
      ['Zen, pay per token, needs OPENCODE_API_KEY', true, ['opencode/claude-sonnet-5-5']],
    ]);
    const keyed = { ...v, providers: { ...v.providers, opencode: { ready: true, env: 'OPENCODE_API_KEY' } } };
    assert.deepEqual(modelGroups(keyed, 'opencode').map((g) => [g.label, g.locked]), [['Free, no key needed', false], ['Go subscription', false], ['Zen, pay per token', false]]);
    assert.deepEqual(modelGroups(v, 'claude-code').map((g) => g.label), [null]);
  });

  it('stores a provider picked without a model as its name, and nothing when that is already what runs', () => {
    assert.equal(pickProvider(view, 'build', 'codex'), 'codex');
    assert.equal(pickProvider(view, 'build', null), null, 'same as default');
    assert.equal(pickProvider(view, 'default', 'claude-code'), null, 'the project already runs on it');
    assert.equal(pickProvider(view, 'default', 'opencode'), 'opencode');
    assert.equal(pickProvider(view, 'build', 'claude-code'), 'claude-code', 'a step keeps its own pick, whatever the default is');
  });

  it('asks for a model on every OpenCode step that has none', () => {
    const s = { ...view.settings, models: { default: 'opencode', plan: 'claude-opus-5-5' } };
    assert.deepEqual(problems(s, view), ['Choose an OpenCode model for Build, Review, Fix review findings, Fix failing CI, Resolve conflicts.']);
    assert.deepEqual(problems({ ...view.settings, models: { default: 'opencode/big-pickle' } }, view), []);
  });

  it('refuses a typed model that belongs to another provider', () => {
    assert.equal(typedModelProblem('opencode', 'gpt-5-codex'), 'OpenCode models look like provider/model.');
    assert.equal(typedModelProblem('codex', 'claude-opus-5-5'), 'That is a Claude Code model. Change the provider to use it.');
    assert.equal(typedModelProblem('claude-code', 'opus'), null);
    assert.equal(modelAgent('opencode'), 'opencode');
  });
});
