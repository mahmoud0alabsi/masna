import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { agentSettings, checkDeployment, loadConfig, pricesOf, prScope, saveConfig, yourLogin, validateProject, DEFAULT_LINEAR_STATES, type FactoryConfig } from '../src/config.ts';
import { parsePolicy, PolicyError } from '../src/policy.ts';
import { applyConfigPatch } from '../src/api/config-edit.ts';
import { project } from './helpers.ts';

describe('pipeline config', () => {
  it('allows pipeline: on without push_token_env (the factory\'s GitHub App can push instead; doctor checks)', () => {
    assert.doesNotThrow(() => validateProject(project('web', { pipeline: true })));
    assert.doesNotThrow(() => validateProject(project('web', { pipeline: true, pushTokenEnv: 'WEB_PUSH_TOKEN' })));
  });

  it('round-trips github_login and a project\'s prs scope, with the deployment\'s default', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    saveConfig({ home, deployment: 'individual', githubLogin: 'dev-1', projects: [project('web', { prs: 'all' }), project('api')] });
    const back = loadConfig(home);
    assert.equal(back.githubLogin, 'dev-1');
    assert.equal(prScope(back, back.projects[0]), 'all');
    assert.equal(prScope(back, back.projects[1]), 'mine');
    assert.equal(prScope({ deployment: 'team' }, back.projects[1]), 'all');
    assert.equal(yourLogin({ githubApp: { appId: 1, slug: 's', owner: 'me' } as any }), 'me');
    assert.equal(yourLogin({ githubApp: { appId: 1, slug: 's', owner: 'acme', orgOwned: true } as any }), null);
    fs.writeFileSync(path.join(home, 'masna.yml'), 'github_login: "not a login!"\n');
    assert.throws(() => loadConfig(home), /github_login/);
  });

  it('refuses the pipeline in a team deployment', () => {
    const cfg: FactoryConfig = { home: '/tmp', deployment: 'team', projects: [project('web', { pipeline: true, pushTokenEnv: 'P' })] };
    const problems = checkDeployment(cfg, { host: '0.0.0.0', port: 1, pollSeconds: 60, dashboardPassword: 'x', webhookSecret: 'y' }, 'postgres');
    assert.ok(problems.some((p) => /pipeline.*individual/.test(p)), problems.join('\n'));
  });

  it('round-trips pipeline, push token, agent and linear settings', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    const p = project('web', {
      pipeline: true,
      pushTokenEnv: 'WEB_PUSH_TOKEN',
      agent: { ...agentSettings(project('x')), runner: 'codex', credentialEnv: 'OPENAI_API_KEY', timeoutMinutes: 15 },
      linear: { apiKeyEnv: 'LINEAR_API_KEY', team: 'ENG', label: 'factory', states: { ...DEFAULT_LINEAR_STATES, plan_review: 'Plan check' } },
    });
    saveConfig({ home, deployment: 'individual', projects: [p] });
    const back = loadConfig(home).projects[0];
    assert.equal(back.pipeline, true);
    assert.equal(back.pushTokenEnv, 'WEB_PUSH_TOKEN');
    assert.equal(agentSettings(back).runner, 'codex');
    assert.equal(agentSettings(back).reviewer, 'claude-code');
    assert.equal(agentSettings(back).timeoutMinutes, 15);
    assert.equal(back.linear?.team, 'ENG');
    assert.equal(back.linear?.states.plan_review, 'Plan check');
    assert.equal(back.linear?.states.done, 'Done');
  });

  it('round-trips the unprotected-branch allowance, and leaves it out when off', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    saveConfig({ home, deployment: 'individual', projects: [project('web', { pipeline: true, pushTokenEnv: 'P', allowUnprotectedBranch: true }), project('api')] });
    assert.match(fs.readFileSync(path.join(home, 'masna.yml'), 'utf8'), /allow_unprotected_branch: on/);
    const [web, api] = loadConfig(home).projects;
    assert.equal(web.allowUnprotectedBranch, true);
    assert.equal(api.allowUnprotectedBranch, undefined);
  });

  it('round-trips delete-branch-after-merge, and leaves it out when off', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    saveConfig({ home, deployment: 'individual', projects: [project('web', { deleteBranch: true }), project('api')] });
    assert.match(fs.readFileSync(path.join(home, 'masna.yml'), 'utf8'), /delete_branch: on/);
    const [web, api] = loadConfig(home).projects;
    assert.equal(web.deleteBranch, true);
    assert.equal(api.deleteBranch, undefined);
  });

  it('round-trips a Linear project, and leaves it out when not set', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    const linear = { apiKeyEnv: 'LINEAR_API_KEY', team: 'PER', label: 'factory', states: { ...DEFAULT_LINEAR_STATES } };
    saveConfig({ home, deployment: 'individual', projects: [project('web', { linear: { ...linear, project: 'Nest Egg' } }), project('api', { linear })] });
    const [web, api] = loadConfig(home).projects;
    assert.equal(web.linear?.project, 'Nest Egg');
    assert.equal(api.linear?.project, undefined);
  });

  it('defaults agent settings to Claude Code with a subscription token', () => {
    const a = agentSettings(project('web'));
    assert.deepEqual([a.runner, a.reviewer, a.credentialEnv, a.reviewerCredentialEnv, a.timeoutMinutes], [
      'claude-code', 'claude-code', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 20,
    ]);
  });
});

describe('policy: people, approvals, pipeline commands', () => {
  const base = 'version: 1\n';
  it('parses people, approvals and pipeline commands', () => {
    const p = parsePolicy(
      base +
        'people:\n  sara: { github: sara-x, linear: sara@example.com }\n' +
        'approvals:\n  - paths: ["src/auth/**"]\n    approvers: [sara]\n' +
        'pipeline:\n  install_command: npm ci\n  test_command: npm test\n',
    );
    assert.deepEqual(p.people.sara, { github: 'sara-x', linear: 'sara@example.com' });
    assert.deepEqual(p.approvals, [{ paths: ['src/auth/**'], approvers: ['sara'] }]);
    assert.equal(p.pipeline.installCommand, 'npm ci');
    assert.equal(p.pipeline.testCommand, 'npm test');
  });

  it('rejects an approver who is not in people', () => {
    assert.throws(
      () => parsePolicy(base + 'approvals:\n  - paths: ["x/**"]\n    approvers: [omar]\n'),
      (e: unknown) => e instanceof PolicyError && /unknown person "omar"/.test(e.message),
    );
  });

  it('defaults to no people, no approvals, no commands', () => {
    const p = parsePolicy(base);
    assert.deepEqual([p.people, p.approvals, p.pipeline], [{}, [], {}]);
  });

  it('prices: saved, loaded, validated, and layered over the defaults', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    saveConfig({ home, deployment: 'individual', projects: [], prices: { 'my-model': { input: 1, output: 2 } } });
    const cfg = loadConfig(home);
    assert.deepEqual(cfg.prices, { 'my-model': { input: 1, output: 2 } });
    const all = pricesOf({ ...cfg, prices: { ...cfg.prices, 'claude-sonnet-5-5': { input: 9, output: 9 } } });
    assert.deepEqual(all['my-model'], { input: 1, output: 2 });
    assert.deepEqual(all['claude-sonnet-5-5'], { input: 9, output: 9 });
    assert.ok(all['claude-opus-5-5'], 'defaults stay');
    fs.writeFileSync(path.join(home, 'masna.yml'), 'prices:\n  m:\n    input: -1\n    output: 2\n');
    assert.throws(() => loadConfig(home), /prices\.m/);
  });
});

describe('tasks at once', () => {
  it('is saved per project, and one is the default that is not written', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-atonce-'));
    saveConfig({ home, deployment: 'individual', projects: [project('web', { tasksAtOnce: 3 }), project('api')] });
    const [web, api] = loadConfig(home).projects;
    assert.equal(web.tasksAtOnce, 3);
    assert.equal(api.tasksAtOnce, undefined);
    const back = applyConfigPatch(web, { tasksAtOnce: 1 });
    assert.ok('next' in back && back.next.tasksAtOnce === undefined);
    assert.ok('error' in applyConfigPatch(web, { tasksAtOnce: 0 }));
    assert.ok('error' in applyConfigPatch(web, { tasksAtOnce: '2' }));
  });
});
