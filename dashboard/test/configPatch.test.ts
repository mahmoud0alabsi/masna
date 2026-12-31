import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { changedRows, configChanges, configPatch, refusedRow, type Config } from '../lib/configPatch.ts';

const base: Config = {
  mode: 'enforce', advisoryChannel: 'comment', tokenEnv: 'T', writeTokenEnv: null, pipeline: true, tasksAtOnce: 1, baseBranch: null, installBeforePlan: false, pushTokenEnv: null, allowUnprotectedBranch: false, prs: null, deleteBranch: false, githubLogin: null,
  agent: { stack: 'node', baseImage: null, runner: 'claude-code', reviewer: 'claude-code', credentialEnv: null, timeoutMinutes: null, handSetImage: null },
  enforce: { identity: 'app', tokenEnv: null, style: 'gate', mergeMethod: 'squash', ciChecks: ['check'], revert: 'auto', revertWatchHours: null },
  linear: null,
  board: null,
  workflow: {
    preset: 'standard', customized: [], hash: '000000000000',
    settings: { buildTasks: true, planMode: 'write', planApproval: 'always', review: 'single', challenger: null, fixRounds: 2, blockAt: 4, screenshots: true, testFirst: 'off', testApproval: false, guardTests: true, specialistsEveryRound: false, localCi: false, memory: true, fixPrComments: false, ciFixRounds: 2, fixOwnPrCi: false, reviewOwnPrs: false, maxReviewLines: null, reviewTests: 3, maxTaskCost: null, models: {}, efforts: {}, specialists: {}, webAccess: 'trusted', webSites: [] as string[], memoryPr: false },
  },
};

describe('configPatch', () => {
  it('sends nothing when nothing changed', () => {
    assert.deepEqual(configPatch(base, structuredClone(base)), {});
    assert.deepEqual(configChanges(base, structuredClone(base)), []);
  });

  it('sends only the changed parts, from every section at once', () => {
    const c = structuredClone(base);
    c.mode = 'advisory';
    c.agent.timeoutMinutes = 30;
    c.enforce.revert = 'ask';
    const p = configPatch(base, c);
    assert.deepEqual(Object.keys(p).sort(), ['agent', 'enforce', 'mode']);
    assert.deepEqual(p.agent, { runner: 'claude-code', reviewer: 'claude-code', timeoutMinutes: 30 }, 'the toolchain is left out when it did not change');
    assert.equal((p.enforce as { revert: string }).revert, 'ask');
    assert.deepEqual(configChanges(base, c), ['Mode Enforce → Advisory', 'Time limit 20 min → 30 min', 'When main breaks revert for me → open a revert PR']);
  });

  it('saves the base branch and installing before planning', () => {
    const c = structuredClone(base);
    c.baseBranch = 'develop';
    c.installBeforePlan = true;
    assert.deepEqual(configPatch(base, c), { baseBranch: 'develop', installBeforePlan: true });
    assert.deepEqual(configChanges(base, c), ['Base branch default → develop', 'Install before planning off → on']);
    assert.deepEqual(changedRows(base, c), ['base-branch', 'install-before-plan']);
    assert.deepEqual(configPatch(c, base), { baseBranch: null, installBeforePlan: false });
  });

  it('sends the toolchain when it changed', () => {
    const c = structuredClone(base);
    c.agent.stack = null;
    c.agent.baseImage = 'ghcr.io/a/b:1';
    assert.deepEqual((configPatch(base, c).agent as Record<string, unknown>).baseImage, 'ghcr.io/a/b:1');
    assert.deepEqual(configChanges(base, c), ['Toolchain node → ghcr.io/a/b:1']);
  });

  it('sends delete-branch-after-merge on its own', () => {
    const c = structuredClone(base);
    c.deleteBranch = true;
    assert.deepEqual(configPatch(base, c), { deleteBranch: true });
    assert.deepEqual(configChanges(base, c), ['Delete branch after merge off → on']);
  });
});

describe('the row of a refused save', () => {
  it('names the rows that hold a change, each once', () => {
    const c = structuredClone(base);
    c.mode = 'advisory';
    c.advisoryChannel = 'check_run';
    c.enforce.revert = 'ask';
    c.enforce.revertWatchHours = 48;
    assert.deepEqual(changedRows(base, c), ['mode', 'watch']);
    assert.deepEqual(changedRows(base, structuredClone(base)), []);
  });
  it('is the one changed row, so the reason shows at the setting', () => {
    const c = structuredClone(base);
    c.enforce.ciChecks = ['check', 'lint'];
    assert.equal(refusedRow(base, c), 'ci');
    c.linear = { team: '', label: 'masna', project: null, apiKeyEnv: 'LINEAR_API_KEY', issues: 'mine', restartReopened: false, subIssues: false, states: {} as never };
    assert.equal(refusedRow(base, c), null, 'with two rows changed the reason could be about either');
    assert.equal(refusedRow(base, structuredClone(base)), null);
  });
});
