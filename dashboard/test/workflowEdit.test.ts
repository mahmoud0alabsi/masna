import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { WorkflowView } from '@api/types.ts';
import { activeSteps, customized, dirty, draftOf, pickPreset, problems, setModel, setSetting, stepAgent, stepModel, summaryLine, summarySteps, workflowPatch, modelAgent, listedProviders, missingKeys, modelGroups, pickProvider, typedModelProblem, addSpecialist, pathSpecialists, removeSpecialist, specialistNameProblem, specialistRows, toggleSpecialist, effortLevels, usualEffort } from '../lib/workflowEdit.ts';

const STD = { buildTasks: true, planMode: 'write', planApproval: 'always', review: 'single', challenger: null, fixRounds: 2, blockAt: 4, screenshots: true, testFirst: 'off', testApproval: false, guardTests: true, specialistsEveryRound: false, localCi: false, memory: true, fixPrComments: false, ciFixRounds: 2, fixOwnPrCi: false, reviewOwnPrs: false, maxReviewLines: null, reviewTests: 3, maxTaskCost: null, models: {}, efforts: {}, specialists: {}, webAccess: 'trusted', webSites: [] as string[], memoryPr: false } as const;
const view: WorkflowView = {
  preset: 'standard', name: 'Standard', summary: '', customized: [], hash: 'h', settings: { ...STD },
  stages: [], lockedBy: [], lockReason: null, editable: true,
  agents: { runner: 'claude-code', reviewer: 'claude-code' },
  builtinSpecialists: [{ id: 'security', name: 'Security', focus: 'security: permissions' }, { id: 'tests', name: 'Tests', focus: 'tests: missing ones' }, { id: 'ux', name: 'UX', focus: 'the experience' }],
  policySpecialists: { byTier: { high: ['security'] }, byPath: [{ glob: 'db/**', lenses: ['tests', 'database'] }], custom: { database: 'migrations roll back' } },
  defaults: {},
  modelChoices: { 'claude-code': [{ id: 'claude-opus-5-5', name: 'Opus 5.5' }], codex: [], opencode: [] },
  effortChoices: { 'claude-code': ['low', 'medium', 'high', 'xhigh', 'max'], codex: ['low', 'medium', 'high', 'xhigh'], opencode: [] },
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
    assert.deepEqual(activeSteps(view.settings), ['plan', 'build', 'review', 'specialists', 'fix', 'ci_fix', 'conflict']);
    assert.deepEqual(activeSteps(pickPreset(view, 'review-only').settings), ['review', 'specialists', 'challenge']);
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

  it('asks for the keys that are missing, and never for one that is saved', () => {
    const missing = missingKeys(v);
    assert.deepEqual(missing.map((m) => [m.agent, m.env]), [['codex', 'OPENAI_API_KEY'], ['opencode', 'OPENCODE_API_KEY']]);
    assert.match(missing[1].why, /free models without a key/);
  });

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

describe('workflow editor: specialists', () => {
  const row = (v: WorkflowView, d: ReturnType<typeof draftOf>, id: string) => specialistRows(v, d.settings).find((r) => r.id === id)!;

  it('shows what the policy requires as locked, and a tick adds on top of it', () => {
    const d0 = draftOf(view);
    assert.deepEqual(specialistRows(view, d0.settings).map((r) => r.name), ['Security', 'Tests', 'UX', 'database']);
    assert.deepEqual(row(view, d0, 'security').cells, { high: 'policy', medium: 'off', low: 'off' });
    assert.deepEqual(row(view, d0, 'database').cells, { high: 'none', medium: 'none', low: 'none' }, 'the policy only runs it by path');
    assert.deepEqual(pathSpecialists(view), [{ glob: 'db/**', names: ['Tests', 'database'] }]);

    const d = toggleSpecialist(view, toggleSpecialist(view, d0, 'medium', 'ux'), 'medium', 'security');
    assert.deepEqual(d.settings.specialists, { medium: ['security', 'ux'] });
    assert.equal(row(view, d, 'ux').cells.medium, 'on');
    assert.deepEqual(customized(view, d), ['specialists']);
    assert.deepEqual(workflowPatch(view, d), { workflow: { preset: 'standard', reset: true, settings: { specialists: { medium: ['security', 'ux'] } } } });
    assert.equal(toggleSpecialist(view, d, 'high', 'security'), d, 'a required one cannot be ticked off');
    assert.equal(dirty(view, toggleSpecialist(view, toggleSpecialist(view, d, 'medium', 'ux'), 'medium', 'security')), false);
  });

  it('adds your own, which can be ticked and removed again', () => {
    const d = addSpecialist(draftOf(view), ' a11y ', ' keyboard use ');
    assert.deepEqual(d.settings.specialists, { custom: { a11y: 'keyboard use' } });
    assert.equal(row(view, d, 'a11y').own, true);
    const on = toggleSpecialist(view, d, 'low', 'a11y');
    assert.deepEqual(on.settings.specialists, { low: ['a11y'], custom: { a11y: 'keyboard use' } });
    assert.equal(dirty(view, removeSpecialist(on, 'a11y')), false);
  });

  it('says why a name cannot be used', () => {
    const d = addSpecialist(draftOf(view), 'a11y', 'x');
    assert.equal(specialistNameProblem(view, d.settings, 'payments'), null);
    for (const name of ['security', 'Tests', 'database', 'A11Y', 'general', 'a:b', '1x']) assert.ok(specialistNameProblem(view, d.settings, name), name);
  });

  it('keeps your specialists when you pick another preset, and names them in the summary', () => {
    const d = toggleSpecialist(view, draftOf(view), 'high', 'ux');
    const careful = pickPreset(view, 'careful', d.settings);
    assert.deepEqual(careful.settings.specialists, { high: ['ux'] });
    assert.match(summaryLine(careful.settings), /two reviewers and your specialists/);
  });

  it('works when the policy could not be read', () => {
    const blind = { ...view, policySpecialists: null };
    assert.deepEqual(specialistRows(blind, view.settings).map((r) => r.id), ['security', 'tests', 'ux']);
    assert.deepEqual(pathSpecialists(blind), []);
  });
});

it('with nothing picked, the default model and effort are the ones its tool reports', () => {
  const v = { ...view, defaults: { 'claude-code': { model: 'claude-opus-5-5', name: 'Opus 5.5', effort: 'medium' } }, modelChoices: { ...view.modelChoices, 'claude-code': [{ id: 'claude-opus-5-5', name: 'Opus 5.5', efforts: ['low', 'medium'], defaultEffort: 'high' }] } };
  assert.deepEqual(effortLevels(v, 'claude-code', null), ['low', 'medium']);
  assert.equal(usualEffort(v, 'claude-code', null), 'medium');
  assert.equal(usualEffort(v, 'claude-code', 'claude-opus-5-5'), 'high');
  assert.equal(usualEffort(v, 'opencode', null), null);
  assert.equal(usualEffort(view, 'claude-code', null), null);
});

describe('workflow editor: the Plan setting', () => {
  it('words the path for each choice, and plans no model when planning is off', () => {
    assert.deepEqual(summarySteps({ ...STD, planMode: 'write' }).slice(0, 2), ['plan', 'you approve']);
    assert.match(summarySteps({ ...STD, planMode: 'task' })[0], /your task is the plan/);
    assert.equal(summarySteps({ ...STD, planMode: 'off' })[0], 'build');
    assert.ok(!activeSteps({ ...STD, planMode: 'off' }).includes('plan'));
  });
});

describe('workflow editor: the specialists\u2019 model', () => {
  it('has its own row while review runs, after Review', () => {
    const on = activeSteps(view.settings);
    assert.equal(on[on.indexOf('review') + 1], 'specialists');
    assert.ok(!activeSteps({ ...view.settings, review: 'off' }).includes('specialists'));
  });

  it('follows Review until a model is picked for them', () => {
    const s = { ...view.settings, models: { review: 'claude-opus-5-5' } };
    assert.deepEqual([stepAgent(view, s, 'specialists'), stepModel(s, 'specialists', 'claude-code')], ['claude-code', 'claude-opus-5-5']);
    const own = { ...view.settings, models: { review: 'claude-opus-5-5', specialists: 'gpt-5-codex' } };
    assert.deepEqual([stepAgent(view, own, 'specialists'), stepModel(own, 'specialists', 'codex')], ['codex', 'gpt-5-codex']);
  });

  it('asks for an OpenCode model once, on Review, when they follow it', () => {
    const s = { ...view.settings, models: { review: 'opencode' } };
    assert.deepEqual(problems(s, view).filter((p) => p.includes('OpenCode')), ['Choose an OpenCode model for Review.']);
  });
});
