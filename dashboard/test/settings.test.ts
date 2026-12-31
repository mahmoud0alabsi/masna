import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SettingsView } from '@api/types.ts';
import { answerOf, GLOBAL_SECTIONS, mergesAlone, presetName, projectSummary, PROJECT_SECTIONS, shortError, stepModels, taskSource } from '../lib/settings.ts';

type Enforce = NonNullable<SettingsView['enforce']>;
const enforce = (over: Partial<Enforce> = {}): Enforce => ({ settings: {}, tiers: [], on: [], killed: { on: false }, policyAuto: null, problems: null, dropBacks: [], recent: [], ...over });
const config = (over: Partial<SettingsView['config']> = {}) =>
  ({
    pipeline: true,
    linear: null,
    board: null,
    agent: { runner: 'opencode', reviewer: 'claude-code' },
    workflow: { preset: 'careful', customized: [], hash: '0', settings: { models: {} } },
    ...over,
  }) as unknown as SettingsView['config'];

describe('settings sections', () => {
  it('have ids that are unique on their page', () => {
    for (const list of [GLOBAL_SECTIONS, PROJECT_SECTIONS]) assert.equal(new Set(list.map((s) => s.id)).size, list.length);
  });
  it('keep the ids other pages link to', () => {
    const all = GLOBAL_SECTIONS.map((s) => s.id);
    for (const id of ['queue', 'github', 'agents', 'projects']) assert.ok(all.includes(id), id);
    const one = PROJECT_SECTIONS.map((s) => s.id);
    for (const id of ['gate', 'github']) assert.ok(one.includes(id), id);
  });
});

describe('answerOf', () => {
  it('prefers the engine’s note, then the page’s words', () => {
    assert.deepEqual(answerOf({ ok: true, note: 'Restart Masna.' }, 'Saved.'), { ok: true, text: 'Restart Masna.' });
    assert.deepEqual(answerOf({ ok: true }, 'Saved.'), { ok: true, text: 'Saved.' });
  });
  it('gives the engine’s reason for a refusal, with its title in front', () => {
    assert.deepEqual(answerOf({ ok: false, title: 'Not allowed', error: 'The tier has not graduated.' }, 'x'), { ok: false, text: 'Not allowed: The tier has not graduated.' });
    assert.deepEqual(answerOf({ ok: false }, 'x'), { ok: false, text: 'Masna refused.' });
  });
});

describe('shortError', () => {
  it('drops the JSON body and cuts to a line', () => {
    assert.equal(shortError('GitHub 403 for /repos/a/b: {"message":"Forbidden"}'), 'GitHub 403 for /repos/a/b');
    assert.equal(shortError('x'.repeat(300)).length, 160);
    assert.equal(shortError('x'.repeat(300), 200).length, 200);
  });
});

describe('what merges by itself', () => {
  it('is nothing outside enforce mode', () => {
    assert.deepEqual(mergesAlone({ mode: 'advisory', enforce: null }), { value: 'Nothing: every pull request needs a person', tone: 'off', mark: 'Off' });
    assert.equal(mergesAlone({ mode: 'observe', enforce: enforce({ on: ['low'] }) }).mark, 'Off');
  });
  it('says stopped before anything else', () => {
    assert.equal(mergesAlone({ mode: 'enforce', enforce: enforce({ on: ['low'], killed: { on: true, scope: 'global' } }) }).mark, 'Stopped');
  });
  it('is nothing yet with no level switched on', () => {
    assert.equal(mergesAlone({ mode: 'enforce', enforce: enforce() }).value, 'Nothing yet: no risk level is switched on');
  });
  it('is held while the branch rules are wrong or unreadable', () => {
    const m = mergesAlone({ mode: 'enforce', enforce: enforce({ on: ['low'], rulesError: 'GitHub 403' }) });
    assert.deepEqual([m.tone, m.mark], ['bad', 'Held']);
    assert.match(m.value, /low risk is switched on/);
    assert.equal(mergesAlone({ mode: 'enforce', enforce: enforce({ on: ['low'], problems: ['x'] }) }).mark, 'Held');
  });
  it('names the levels that merge', () => {
    assert.deepEqual(mergesAlone({ mode: 'enforce', enforce: enforce({ on: ['low', 'medium'] }) }), { value: 'Low and medium risk pull requests, once their checks pass', tone: 'ok', mark: 'On' });
  });
});

describe('where tasks come from', () => {
  it('says off, Linear, the board, or only here', () => {
    assert.equal(taskSource(config({ pipeline: false })).tone, 'off');
    assert.equal(taskSource(config({ linear: { team: 'PER', label: 'factory', project: null, apiKeyEnv: 'K', issues: 'mine' as const, restartReopened: false, subIssues: false, states: {} as never } })).value, 'On, from Linear team PER (label factory) and from here');
    assert.equal(taskSource(config({ board: { url: 'u', tokenEnv: 'T', restartReopened: false } })).value, 'On, from the GitHub board and from here');
    assert.equal(taskSource(config()).value, 'On, for tasks you start here');
  });
});

describe('the project summary', () => {
  it('has one line each for what Masna may do, tasks and merging, with the section that changes it', () => {
    const lines = projectSummary({ mode: 'enforce', enforce: enforce({ on: ['low'] }), config: config() });
    assert.deepEqual(lines.map((l) => [l.key, l.mark, l.section]), [['may', 'Enforce', 'general'], ['tasks', 'On', 'tasks'], ['merges', 'On', 'gate']]);
    const watch = projectSummary({ mode: 'observe', enforce: null, config: config({ pipeline: false }) });
    assert.deepEqual(watch.map((l) => [l.mark, l.tone]), [['Observe', 'off'], ['Off', 'off'], ['Off', 'off']]);
  });
});

describe('step models', () => {
  it('uses the step’s model, then the default, then the project’s agent', () => {
    const c = config({ workflow: { preset: 'careful', customized: [], hash: '0', settings: { models: { plan: 'claude-opus-5-5', default: 'some/model' } } } as unknown as SettingsView['config']['workflow'] });
    const steps = stepModels(c);
    assert.deepEqual(steps.map((s) => s.step), ['Plan', 'Build', 'Review', 'Challenge']);
    assert.equal(steps[0].model, 'Opus 5.5');
    assert.equal(steps[1].model, 'some/model');
    assert.deepEqual(stepModels(config()).map((s) => s.model), ['OpenCode, its default model', 'OpenCode, its default model', 'Claude Code, its default model', 'Claude Code, its default model']);
  });
  it('names a preset as the Workflow page does', () => {
    assert.equal(presetName('careful'), 'Careful');
    assert.equal(presetName('review-only'), 'Review only');
  });
});
