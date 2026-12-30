import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Actions } from '../src/api/actions.ts';
import { applyConfigPatch, editableOf } from '../src/api/config-edit.ts';
import { loadConfig, saveConfig, stepSetup, workflowOf } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { FactoryService } from '../src/service.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { applyWorkflowFlags } from '../src/cli-tasks.ts';
import {
  parseWorkflow, PRESET_SETTINGS, PRESETS, resolveWorkflow, withPlanMode, serializeWorkflow, severityLabel, stagesOf, validateWorkflow, workflowHash, WorkflowError, workflowProblems,
} from '../src/workflow/workflow.ts';
import { FakeHost, project } from './helpers.ts';

const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sf-wf-'));

describe('workflows', () => {
  it('a project without a workflow runs Standard, which is the pipeline as it was', () => {
    const w = workflowOf(project('web'));
    assert.equal(w.preset, 'standard');
    assert.deepEqual(w.customized, []);
    assert.deepEqual(w.settings, {
      buildTasks: true, planMode: 'write', planApproval: 'always', review: 'single', challenger: null, testFirst: 'off', testApproval: false, guardTests: true, fixRounds: 2, blockAt: 4,
      screenshots: true, localCi: false, memory: true, fixPrComments: false, ciFixRounds: 2, fixOwnPrCi: false, reviewOwnPrs: false, maxReviewLines: null, reviewTests: 3, maxTaskCost: 10, models: {}, efforts: {},
      specialistsEveryRound: false, specialists: {}, webAccess: 'trusted', webSites: [], memoryPr: false,
    });
  });

  it('every preset is a valid workflow', () => {
    for (const preset of PRESETS) {
      assert.deepEqual(workflowProblems(PRESET_SETTINGS[preset]), [], preset);
      assert.doesNotThrow(() => validateWorkflow({ preset, overrides: {} }));
    }
  });

  it('names severities from P1, the lowest, to P5, the highest', () => {
    assert.equal(severityLabel(1), 'P1 nitpick');
    assert.equal(severityLabel(5), 'P5 critical');
  });

  it('applies overrides on top of the preset and says which settings differ', () => {
    const w = resolveWorkflow({ preset: 'careful', overrides: { fixRounds: 4 } });
    assert.equal(w.settings.fixRounds, 4);
    assert.equal(w.settings.review, 'debate', 'the rest comes from the preset');
    assert.deepEqual(w.customized, ['fixRounds']);
  });

  it('gives the same hash to the same workflow, and a new one when anything changes', () => {
    const a = resolveWorkflow({ preset: 'standard', overrides: {} }).hash;
    assert.equal(a, resolveWorkflow(undefined).hash);
    assert.notEqual(a, resolveWorkflow({ preset: 'standard', overrides: { fixRounds: 3 } }).hash);
    assert.notEqual(a, resolveWorkflow({ preset: 'careful', overrides: {} }).hash);
    assert.match(a, /^[0-9a-f]{12}$/);
  });

  it('reads masna.yml spelling, drops overrides equal to the preset, and writes it back the same', () => {
    const w = parseWorkflow({ preset: 'fast', fix_rounds: 3, screenshots: 'on', block_at: 'P5', plan_approval: 'skip-low-risk' });
    assert.deepEqual(w, { preset: 'fast', overrides: { fixRounds: 3, screenshots: true } }, 'block_at P5 and skip-low-risk are already Fast');
    assert.deepEqual(serializeWorkflow(w), { preset: 'fast', fix_rounds: 3, screenshots: 'on' });
    assert.deepEqual(parseWorkflow(serializeWorkflow(w)), w);
    assert.deepEqual(parseWorkflow('careful'), { preset: 'careful', overrides: {} });
    assert.equal(serializeWorkflow({ preset: 'standard', overrides: {} }), undefined, 'plain Standard writes nothing');
  });

  it('refuses unknown presets, unknown settings, bad values and settings that conflict', () => {
    assert.throws(() => parseWorkflow({ preset: 'yolo' }), /preset must be one of/);
    assert.throws(() => parseWorkflow({ preset: 'standard', fix_round: 3 }), /unknown workflow setting "fix_round"/);
    assert.throws(() => parseWorkflow({ fix_rounds: 9 }), /0 to 5/);
    assert.throws(() => parseWorkflow({ block_at: 'P1' }), /P3, P4 or P5/);
    assert.throws(() => parseWorkflow({ challenger: 'gpt' }), /claude-code, codex or opencode/);
    assert.throws(() => validateWorkflow({ preset: 'review-only', overrides: { reviewOwnPrs: false } }), /does nothing/);
    assert.throws(() => validateWorkflow({ preset: 'review-only', overrides: { fixPrComments: true } }), /needs building tasks/);
    assert.throws(() => validateWorkflow({ preset: 'standard', overrides: { review: 'off' } }), /fix rounds need review/);
    assert.doesNotThrow(() => validateWorkflow({ preset: 'standard', overrides: { review: 'off', fixRounds: 0 } }));
  });

  it('keeps the gate, merge and watch stages on in every workflow, and turns the rest on as set', () => {
    for (const preset of PRESETS) {
      const stages = stagesOf(PRESET_SETTINGS[preset]);
      for (const id of ['gate', 'merge', 'watch']) {
        const s = stages.find((x) => x.id === id)!;
        assert.ok(s.on && s.locked, `${preset}: ${id}`);
      }
    }
    const on = (preset: keyof typeof PRESET_SETTINGS) => stagesOf(PRESET_SETTINGS[preset]).filter((s) => s.on && !s.locked).map((s) => s.id);
    assert.deepEqual(on('standard'), ['plan', 'approve', 'build', 'screenshots', 'review', 'fix', 'pr', 'ci-fixes']);
    assert.deepEqual(on('careful'), ['plan', 'approve', 'tests', 'build', 'screenshots', 'review', 'challenge', 'fix', 'local-ci', 'pr', 'pr-fixes', 'ci-fixes']);
    assert.match(stagesOf(PRESET_SETTINGS.fast).find((s) => s.id === 'ci-fixes')!.note!, /Up to 1 round, then the PR is yours/);
    assert.equal(stagesOf({ ...PRESET_SETTINGS.standard, ciFixRounds: 0 }).find((s) => s.id === 'ci-fixes')!.on, false);
    assert.equal(stagesOf(PRESET_SETTINGS.standard).find((s) => s.id === 'own-pr-ci')!.on, false, 'off unless you switch it on');
    assert.match(stagesOf({ ...PRESET_SETTINGS.standard, fixOwnPrCi: true }).find((s) => s.id === 'own-pr-ci')!.note!, /onto your branch, up to 2 rounds\. Never anyone else's PR/);
    assert.deepEqual(workflowProblems({ ...PRESET_SETTINGS.standard, fixOwnPrCi: true, ciFixRounds: 0 }), ['fixing CI on your own PRs needs CI fix rounds above 0']);
    assert.deepEqual(workflowProblems({ ...PRESET_SETTINGS['review-only'], fixOwnPrCi: true, ciFixRounds: 2 }), [], 'Review only can fix CI on your PRs');
    assert.deepEqual(on('review-only'), ['own-pr-review']);
    assert.match(stagesOf(PRESET_SETTINGS.fast).find((s) => s.id === 'approve')!.note!, /Low-risk/);
  });

  it('stores the workflow in masna.yml and loads it back; projects without one stay Standard', () => {
    const h = home();
    saveConfig({ home: h, deployment: 'individual', projects: [project('web', { workflow: { preset: 'careful', overrides: { fixRounds: 4 } } }), project('api')] });
    const text = fs.readFileSync(path.join(h, 'masna.yml'), 'utf8');
    assert.match(text, /workflow:\n\s+preset: careful\n\s+fix_rounds: 4/);
    const cfg = loadConfig(h);
    assert.deepEqual(cfg.projects[0].workflow, { preset: 'careful', overrides: { fixRounds: 4 } });
    assert.equal(cfg.projects[1].workflow, undefined);
    assert.equal(workflowOf(cfg.projects[1]).preset, 'standard');
  });

  it('names the project when masna.yml has a bad workflow', () => {
    const h = home();
    fs.writeFileSync(path.join(h, 'masna.yml'), 'projects:\n  - id: web\n    repo: acme/web\n    workflow: { preset: careful, fix_rounds: 12 }\n');
    assert.throws(() => loadConfig(h), /project web: workflow fix_rounds must be a whole number from 0 to 5/);
  });

  it('changes the workflow from the dashboard: preset, single settings, clearing and reset', () => {
    const p = project('web');
    assert.equal(editableOf(p).workflow.preset, 'standard');
    const r = applyConfigPatch(p, { workflow: { preset: 'careful', settings: { fixRounds: 4 } } });
    assert.ok('next' in r, JSON.stringify(r));
    assert.deepEqual(r.next.workflow, { preset: 'careful', overrides: { fixRounds: 4 } });
    assert.deepEqual(r.changed, ['workflow']);
    assert.deepEqual(editableOf(r.next).workflow.customized, ['fixRounds']);

    const keep = applyConfigPatch(r.next, { workflow: { preset: 'fast' } });
    assert.ok('next' in keep && keep.next.workflow?.overrides.fixRounds === 4, 'a new preset keeps your changes');
    const reset = applyConfigPatch(r.next, { workflow: { preset: 'fast', reset: true } });
    assert.ok('next' in reset);
    assert.deepEqual(reset.next.workflow, { preset: 'fast', overrides: {} });
    const cleared = applyConfigPatch(r.next, { workflow: { settings: { fixRounds: null } } });
    assert.ok('next' in cleared);
    assert.deepEqual(cleared.next.workflow, { preset: 'careful', overrides: {} });
    const back = applyConfigPatch(r.next, { workflow: { preset: 'standard', reset: true } });
    assert.ok('next' in back && back.next.workflow === undefined, 'plain Standard is stored as nothing');
  });

  it('refuses bad workflow changes from the dashboard', () => {
    const err = (patch: unknown) => {
      const r = applyConfigPatch(project('web'), patch);
      return 'error' in r ? r.error : '';
    };
    assert.match(err({ workflow: { preset: 'yolo' } }), /workflow preset must be one of/);
    assert.match(err({ workflow: { settings: { fixRounds: 7 } } }), /0 to 5/);
    assert.match(err({ workflow: { settings: { gate: false } } }), /not a workflow setting/);
    assert.match(err({ workflow: { steps: [] } }), /cannot be changed/);
    assert.match(err({ workflow: { preset: 'review-only', settings: { reviewOwnPrs: false } } }), /does nothing/);
  });

  it('records a workflow change on the ledger with its preset and hash', async () => {
    const h = home();
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const service = new FactoryService({ home: h, deployment: 'individual', projects: [project('web')] }, ledger, { hostFor: () => new FakeHost(), log: () => {}, tasks: null });
    const actions = new Actions({ service, actor: 'me@x', passwordSet: false });
    const r = await actions.editConfig('web', { workflow: { preset: 'fast', settings: { fixRounds: 2 } } });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(service.project('web')!.workflow, { preset: 'fast', overrides: { fixRounds: 2 } });
    assert.deepEqual(loadConfig(h).projects[0].workflow, { preset: 'fast', overrides: { fixRounds: 2 } });
    const ev = (await ledger.events({ project: 'web', limit: 5 })).find((e) => e.type === 'config.changed')!;
    assert.deepEqual((ev.payload as any).workflow, { preset: 'fast', customized: ['fixRounds'], hash: workflowOf(service.project('web')!).hash });
  });

  it('refuses a dashboard task for a project whose workflow does not build tasks', async () => {
    const h = home();
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const store = new TaskStore(ledger);
    const p = project('web', { pipeline: true, workflow: { preset: 'review-only', overrides: {} } });
    const service = new FactoryService({ home: h, deployment: 'individual', projects: [p] }, ledger, {
      hostFor: () => new FakeHost(), log: () => {}, tasks: { store, pipeline: {} as any, trackerFor: () => null },
    });
    const actions = new Actions({ service, actor: 'me@x', passwordSet: false });
    const r = await actions.createTask('web', 'Add CSV', '');
    assert.equal(r.status, 409);
    assert.match(r.error!, /Review only workflow, which does not build tasks/);
    p.workflow = { preset: 'fast', overrides: {} };
    const ok = await actions.createTask('web', 'Add CSV', '');
    assert.equal(ok.ok, true, ok.error);
    assert.equal((await store.workflow((ok as any).id)).preset, 'fast', 'the task keeps the workflow it was created with');
  });

  it('refuses to change the workflow while tasks are on their way to a PR, and names them', async () => {
    const h = home();
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const store = new TaskStore(ledger);
    const service = new FactoryService({ home: h, deployment: 'individual', projects: [project('web', { pipeline: true })] }, ledger, {
      hostFor: () => new FakeHost(), log: () => {}, tasks: { store, pipeline: {} as any, trackerFor: () => null },
    });
    const actions = new Actions({ service, actor: 'me@x', passwordSet: false });
    const t = await store.create({ project: 'web', source: 'dashboard', title: 'Add CSV', body: '' });
    await store.transition(t.id, ['new'], 'building', {}, { type: 't' });
    const r = await actions.editConfig('web', { workflow: { preset: 'fast' } });
    assert.equal(r.status, 409);
    assert.match(r.error!, /1 task is still running under the current workflow: #1 Add CSV \(building\)/);
    assert.equal(service.project('web')!.workflow, undefined, 'nothing changed');
    const other = await actions.editConfig('web', { mode: 'advisory' });
    assert.equal(other.ok, true, 'other settings still save');

    await store.transition(t.id, ['building'], 'pr_open', {}, { type: 't' });
    const ok = await actions.editConfig('web', { workflow: { preset: 'fast' } });
    assert.equal(ok.ok, true, 'a task with an open PR keeps its own workflow and does not hold the project');
  });

  it('sets the workflow from CLI flags, with "preset" putting a setting back', () => {
    const p = applyWorkflowFlags(project('web'), { workflow: 'careful', 'fix-rounds': '4', screenshots: 'off' });
    assert.deepEqual(p.workflow, { preset: 'careful', overrides: { fixRounds: 4, screenshots: false } });
    const back = applyWorkflowFlags(p, { 'fix-rounds': 'preset' });
    assert.deepEqual(back.workflow, { preset: 'careful', overrides: { screenshots: false } });
    assert.deepEqual(applyWorkflowFlags(p, { 'workflow-reset': true }).workflow, { preset: 'careful', overrides: {} });
    assert.equal(applyWorkflowFlags(project('web'), { 'block-at': 'P4' }).workflow, undefined, 'Standard with nothing changed stores nothing');
    assert.throws(() => applyWorkflowFlags(project('web'), { 'fix-rounds': '9' }), /0 to 5/);
    assert.throws(() => applyWorkflowFlags(project('web'), { workflow: 'yolo' }), /preset must be one of/);
    const same = project('web');
    assert.equal(applyWorkflowFlags(same, {}), same);
  });
});

describe('workflow specialists', () => {
  const custom = { a11y: 'screen readers and keyboard use' };

  it('are read from masna.yml and written back in one order, empty risk levels left out', () => {
    const w = parseWorkflow({ preset: 'standard', specialists: { medium: ['a11y', 'tests', 'security', 'tests'], low: [], custom: { a11y: ' screen readers and keyboard use ' } } })!;
    assert.deepEqual(w.overrides.specialists, { medium: ['security', 'tests', 'a11y'], custom });
    assert.deepEqual(serializeWorkflow(w), { preset: 'standard', specialists: { medium: ['security', 'tests', 'a11y'], custom } });
    assert.deepEqual(resolveWorkflow(w).customized, ['specialists']);
    assert.equal(parseWorkflow({ specialists: { high: [] } })!.overrides.specialists, undefined);
    assert.equal(parseWorkflow({ specialists: null })!.overrides.specialists, undefined);
  });

  it('leave the hash of a workflow without them as it was', () => {
    const { specialists: _, ...before } = PRESET_SETTINGS.standard;
    assert.equal(workflowHash('standard', PRESET_SETTINGS.standard), workflowHash('standard', before as typeof PRESET_SETTINGS.standard));
    assert.notEqual(resolveWorkflow({ preset: 'standard', overrides: { specialists: { high: ['security'] } } }).hash, resolveWorkflow(undefined).hash);
  });

  it('refuse what cannot run', () => {
    for (const bad of [
      'security', { high: 'security' }, { huge: ['security'] }, { high: ['secuirty'] }, { high: ['constructor'] },
      { custom: { security: 'mine' } }, { custom: { General: 'mine' } }, { custom: { x: '' } }, { custom: { 'a:b': 'x' } },
      { custom: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`s${i}`, 'x'])) },
    ]) assert.throws(() => parseWorkflow({ specialists: bad }), WorkflowError, JSON.stringify(bad));
  });

  it('can be set and cleared from the dashboard', () => {
    const set = applyConfigPatch(project('web'), { workflow: { preset: 'standard', reset: true, settings: { specialists: { high: ['security'], custom } } } });
    assert.ok(!('error' in set));
    assert.deepEqual(set.next.workflow, { preset: 'standard', overrides: { specialists: { high: ['security'], custom } } });
    const cleared = applyConfigPatch(set.next, { workflow: { settings: { specialists: {} } } });
    assert.ok(!('error' in cleared));
    assert.equal(cleared.next.workflow, undefined);
  });
});

describe('the specialists model', () => {
  const settings = (o: object) => resolveWorkflow({ preset: 'standard', overrides: o }).settings;
  const who = (o: object) => {
    const { kind, model, effort } = stepSetup({ agent: { runner: 'claude-code', reviewer: 'claude-code' } } as never, settings(o), 'specialists');
    return [kind, model, effort];
  };

  it('follows the Review step while nothing is picked for them', () => {
    assert.deepEqual(who({}), ['claude-code', null, null]);
    assert.deepEqual(who({ models: { default: 'claude-sonnet-5-5', review: 'claude-opus-5-5' }, efforts: { review: 'high' } }), ['claude-code', 'claude-opus-5-5', 'high']);
    assert.deepEqual(who({ models: { review: 'gpt-5-codex' } }), ['codex', 'gpt-5-codex', null]);
  });

  it('runs on the model picked for them, without the Review step\'s effort', () => {
    assert.deepEqual(who({ models: { review: 'claude-opus-5-5', specialists: 'claude-haiku-5-5' }, efforts: { review: 'high' } }), ['claude-code', 'claude-haiku-5-5', null]);
    assert.deepEqual(who({ models: { review: 'claude-opus-5-5' }, efforts: { review: 'high', specialists: 'low' } }), ['claude-code', 'claude-opus-5-5', 'low']);
    assert.deepEqual(who({ models: { specialists: 'gpt-5-codex' } }), ['codex', 'gpt-5-codex', null]);
  });
});

describe('the Plan setting', () => {
  it('defaults to writing a plan, reads a bare YAML off, and keeps old hashes', () => {
    const std = resolveWorkflow(undefined);
    assert.equal(std.settings.planMode, 'write');
    assert.equal(withPlanMode(std, 'write').hash, std.hash);
    assert.equal(parseWorkflow({ plan: false })!.overrides.planMode, 'off');
    assert.equal(parseWorkflow({ plan: 'task' })!.overrides.planMode, 'task');
    assert.deepEqual(serializeWorkflow({ preset: 'standard', overrides: { planMode: 'task' } }), { preset: 'standard', plan: 'task' });
    assert.throws(() => parseWorkflow({ plan: 'none' }), /plan must be write, task, off/);
  });

  it("takes one task's own choice on top of the project's", () => {
    const own = withPlanMode(resolveWorkflow(undefined), 'off');
    assert.deepEqual([own.settings.planMode, own.customized], ['off', ['planMode']]);
    assert.notEqual(own.hash, resolveWorkflow(undefined).hash);
    const stages = new Map(stagesOf(own.settings).map((x) => [x.id, x.on]));
    assert.deepEqual([stages.get('plan'), stages.get('approve'), stages.get('build')], [false, false, true]);
  });
});
