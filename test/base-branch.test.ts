import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Actions } from '../src/api/actions.ts';
import { applyConfigPatch, editableOf } from '../src/api/config-edit.ts';
import { applyPipelineFlags } from '../src/cli-tasks.ts';
import { loadConfig, saveConfig, validateProject, DEFAULT_LINEAR_STATES } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { DEFAULT_BOARD_STATES } from '../src/config.ts';
import { parsePolicy } from '../src/policy.ts';
import { Ledger } from '../src/ledger.ts';
import { FactoryService } from '../src/service.ts';
import { createTaskSystem } from '../src/tasks/wiring.ts';
import { examplePolicyText, FakeHost, project } from './helpers.ts';

const host = () => {
  const h = new FakeHost();
  h.files.set('main:.masna/policy.yml', examplePolicyText);
  return h;
};
const ledgerIn = () => Ledger.open(new SqliteDb(':memory:'));
const home = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));

describe('installing before planning, and check commands', () => {
  it('keeps the setting in masna.yml, from the settings and the command line', () => {
    const dir = home();
    const p = applyPipelineFlags(project('web'), { 'install-before-plan': 'on' });
    assert.equal(p.installBeforePlan, true);
    saveConfig({ home: dir, deployment: 'individual', projects: [p] });
    assert.match(fs.readFileSync(path.join(dir, 'masna.yml'), 'utf8'), /install_before_plan: true/);
    assert.equal(loadConfig(dir).projects[0].installBeforePlan, true);
    assert.equal(applyPipelineFlags(p, { 'install-before-plan': 'off' }).installBeforePlan, undefined);
    const set = applyConfigPatch(project('web'), { installBeforePlan: true });
    assert.ok('next' in set && set.next.installBeforePlan === true && editableOf(set.next).installBeforePlan);
  });

  it('reads check commands from the policy, and refuses anything but a list of them', () => {
    assert.deepEqual(parsePolicy('version: 1\npipeline:\n  check_commands: ["npm run lint"]\n').pipeline.checkCommands, ['npm run lint']);
    assert.throws(() => parsePolicy('version: 1\npipeline:\n  check_commands: npm run lint\n'), /check_commands/);
  });
});

describe('restarting reopened board cards', () => {
  it('keeps the setting in masna.yml, from the settings and the command line', () => {
    const dir = home();
    const board = { url: 'https://github.com/users/dev/projects/1', tokenEnv: 'MASNA_BOARD_TOKEN', states: { ...DEFAULT_BOARD_STATES } };
    const p = applyPipelineFlags(project('web', { board }), { 'board-restart': 'on' });
    assert.equal(p.board!.restartReopened, true);
    saveConfig({ home: dir, deployment: 'individual', projects: [p] });
    assert.match(fs.readFileSync(path.join(dir, 'masna.yml'), 'utf8'), /restart_reopened: true/);
    assert.equal(loadConfig(dir).projects[0].board!.restartReopened, true);
    assert.equal(applyPipelineFlags(p, { 'board-token-env': 'OTHER' }).board!.restartReopened, true);
    assert.equal(applyPipelineFlags(p, { 'board-restart': 'off' }).board!.restartReopened, undefined);
    assert.throws(() => applyPipelineFlags(project('web'), { 'board-restart': 'on' }), /needs a GitHub board/);
    const set = applyConfigPatch(project('web', { board }), { board: { restartReopened: true } });
    assert.ok('next' in set && set.next.board!.restartReopened === true && editableOf(set.next).board!.restartReopened);
  });
});

describe('sub-issues setting', () => {
  it('keeps it in masna.yml, from the settings and the command line', () => {
    const dir = home();
    const linear = { apiKeyEnv: 'LINEAR_API_KEY', team: 'ENG', label: 'masna', states: { ...DEFAULT_LINEAR_STATES } };
    const p = applyPipelineFlags(project('web', { linear }), { 'linear-sub-issues': 'on' });
    assert.equal(p.linear!.subIssues, true);
    saveConfig({ home: dir, deployment: 'individual', projects: [p] });
    assert.match(fs.readFileSync(path.join(dir, 'masna.yml'), 'utf8'), /sub_issues: true/);
    assert.equal(loadConfig(dir).projects[0].linear!.subIssues, true);
    assert.equal(applyPipelineFlags(p, { 'linear-label': 'other' }).linear!.subIssues, true);
    assert.equal(applyPipelineFlags(p, { 'linear-sub-issues': 'off' }).linear!.subIssues, undefined);
    const set = applyConfigPatch(project('web', { linear }), { linear: { subIssues: true } });
    assert.ok('next' in set && set.next.linear!.subIssues === true && editableOf(set.next).linear!.subIssues);
  });
});

describe('restarting reopened issues', () => {
  it('is kept in masna.yml and set from the command line', () => {
    const dir = home();
    const linear = { apiKeyEnv: 'K', team: 'ENG', label: 'masna', states: { ...DEFAULT_LINEAR_STATES } };
    const p = applyPipelineFlags(project('web', { linear }), { 'linear-restart': 'on' });
    assert.equal(p.linear?.restartReopened, true);
    saveConfig({ home: dir, deployment: 'individual', projects: [p] });
    assert.match(fs.readFileSync(path.join(dir, 'masna.yml'), 'utf8'), /restart_reopened: true/);
    assert.equal(loadConfig(dir).projects[0].linear?.restartReopened, true);
    assert.equal(applyPipelineFlags(p, { 'linear-restart': 'off' }).linear?.restartReopened, undefined);
  });
});

describe('a project\'s base branch', () => {
  it('is kept in masna.yml, set by the settings and the command line, and cleared back to GitHub\'s default', () => {
    const dir = home();
    saveConfig({ home: dir, deployment: 'individual', projects: [project('web', { baseBranch: 'refactor/data-layer' })] });
    assert.match(fs.readFileSync(path.join(dir, 'masna.yml'), 'utf8'), /base_branch: refactor\/data-layer/);
    assert.equal(loadConfig(dir).projects[0].baseBranch, 'refactor/data-layer');

    const set = applyConfigPatch(project('web'), { baseBranch: ' develop ' });
    assert.ok('next' in set && set.next.baseBranch === 'develop', JSON.stringify(set));
    assert.equal(editableOf(set.next).baseBranch, 'develop');
    const cleared = applyConfigPatch(set.next, { baseBranch: null });
    assert.ok('next' in cleared && cleared.next.baseBranch === undefined);

    const cli = applyPipelineFlags(project('web'), { 'base-branch': 'develop' });
    assert.equal(cli.baseBranch, 'develop');
    assert.equal(applyPipelineFlags(cli, { 'base-branch': 'default' }).baseBranch, undefined);
  });

  it('refuses a name git would read as something else', () => {
    for (const bad of ['-x', 'a..b', 'a b', '/a', 'a/', 'a:b', 'x.lock']) {
      assert.throws(() => validateProject(project('web', { baseBranch: bad })), /base_branch/, bad);
    }
    validateProject(project('web', { baseBranch: 'release/v2.1' }));
  });

  it('is where tasks start and open their pull request, while the policy still comes from the default branch', async () => {
    const p = project('web', { pipeline: true, baseBranch: 'develop' });
    const sys = createTaskSystem({ home: home(), deployment: 'individual', projects: [p] }, await ledgerIn(), { hostFor: host, log: () => {} });
    const loaded = await (sys.pipeline as any).d.loadPolicy(p);
    assert.equal(loaded.defaultBranch, 'develop');
    assert.ok(loaded.policy);
    delete p.baseBranch;
    assert.equal((await (sys.pipeline as any).d.loadPolicy(p)).defaultBranch, 'main');
  });

  it('cannot change while a task has no pull request yet', async () => {
    const dir = home();
    const cfg = { home: dir, deployment: 'individual' as const, projects: [project('web', { pipeline: true })] };
    saveConfig(cfg);
    const service = new FactoryService(cfg, await ledgerIn(), { hostFor: host, log: () => {} });
    const actions = new Actions({ service, actor: 'me@x', passwordSet: false });
    const t = await service.tasks!.store.create({ project: 'web', source: 'dashboard', title: 'x', body: '' });
    const refused = await actions.editConfig('web', { baseBranch: 'develop' });
    assert.equal(refused.status, 409);
    assert.match(refused.error!, /#1/);
    await service.tasks!.store.update(t.id, { prNumber: 4 }, { type: 'task.synced', payload: {} });
    assert.equal((await actions.editConfig('web', { baseBranch: 'develop' })).ok, true);
    assert.equal(loadConfig(dir).projects[0].baseBranch, 'develop');
  });
});
