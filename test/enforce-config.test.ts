import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { applyEnforceFlags } from '../src/cli-enforce.ts';
import { enforceEnvMissing, enforceSettings, loadConfig, saveConfig, validateProject, type FactoryConfig } from '../src/config.ts';
import { project } from './helpers.ts';

describe('enforce settings', () => {
  it('fills enforce defaults', () => {
    assert.deepEqual(enforceSettings({}), {
      style: 'gate', identity: 'app', appIdEnv: 'FACTORY_APP_ID', appKeyEnv: 'FACTORY_APP_PRIVATE_KEY', mergeMethod: 'squash', ciChecks: [],
      revert: 'auto', revertWatchHours: 24,
    });
  });

  it('revert settings default to auto and 24 hours; bad values name the key', () => {
    assert.throws(() => validateProject(project('web', { enforce: { revert: 'sometimes' as any } })), /enforce.revert/);
    assert.throws(() => validateProject(project('web', { enforce: { revertWatchHours: 0 } })), /revert_watch_hours/);
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-rev-'));
    saveConfig({ home, deployment: 'individual', projects: [project('web', { enforce: { revert: 'ask', revertWatchHours: 6 } })] });
    const back = enforceSettings(loadConfig(home).projects[0]);
    assert.equal(back.revert, 'ask');
    assert.equal(back.revertWatchHours, 6);
  });

  it('loads and saves enforce settings round-trip', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-enf-'));
    const enforce = { style: 'reviews' as const, identity: 'token' as const, appIdEnv: 'A_ID', appKeyEnv: 'A_KEY', tokenEnv: 'WEB_ENFORCE', mergeMethod: 'rebase' as const, ciChecks: ['test', 'lint'], revert: 'auto' as const, revertWatchHours: 24 };
    const cfg: FactoryConfig = { home, deployment: 'individual', projects: [project('web', { mode: 'enforce', enforce })] };
    saveConfig(cfg);
    const back = loadConfig(home).projects[0];
    assert.equal(back.mode, 'enforce');
    assert.deepEqual(enforceSettings(back), enforce);
    assert.match(fs.readFileSync(path.join(home, 'factory.yml'), 'utf8'), /ci_checks:\n\s+- test\n\s+- lint/);
  });

  it('rejects bad style, identity, merge method and env names', () => {
    assert.throws(() => validateProject(project('web', { enforce: { style: 'loose' as any } })), /enforce.style/);
    assert.throws(() => validateProject(project('web', { enforce: { identity: 'pat' as any } })), /enforce.identity/);
    assert.throws(() => validateProject(project('web', { enforce: { mergeMethod: 'yolo' as any } })), /enforce.merge_method/);
    assert.throws(() => validateProject(project('web', { enforce: { appKeyEnv: '-----BEGIN' } })), /env var name/);
  });

  it('identity token requires token_env', () => {
    assert.throws(() => validateProject(project('web', { enforce: { identity: 'token' } })), /token_env/);
  });

  it('accepts mode enforce', () => {
    assert.doesNotThrow(() => validateProject(project('web', { mode: 'enforce' })));
  });

  it('enforceEnvMissing lists unset identity vars', () => {
    assert.deepEqual(enforceEnvMissing(project('web'), {}), ['FACTORY_APP_ID', 'FACTORY_APP_PRIVATE_KEY']);
    assert.deepEqual(enforceEnvMissing(project('web'), { FACTORY_APP_ID: '1', FACTORY_APP_PRIVATE_KEY: 'k' }), []);
    assert.deepEqual(enforceEnvMissing(project('web', { enforce: { identity: 'token', tokenEnv: 'T' } }), {}), ['T']);
  });
});

describe('factory project set: enforce flags', () => {
  it('refuses mode enforce while the identity env vars are unset', () => {
    assert.throws(() => applyEnforceFlags(project('web'), { mode: 'enforce' }, {}), /FACTORY_APP_ID, FACTORY_APP_PRIVATE_KEY/);
    const p = applyEnforceFlags(project('web'), { mode: 'enforce', 'ci-check': ['test'] }, { FACTORY_APP_ID: '1', FACTORY_APP_PRIVATE_KEY: 'k' });
    assert.equal(p.mode, 'enforce');
  });

  it('refuses software-factory/gate as a CI check (it would wait for itself)', () => {
    assert.throws(() => applyEnforceFlags(project('web'), { 'ci-check': ['test', 'software-factory/gate'] }, {}), /cannot list software-factory\/gate/);
    assert.throws(() => validateProject(project('web', { enforce: { ciChecks: ['software-factory/gate'] } })), /cannot list software-factory\/gate/);
  });

  it('refuses mode enforce with no CI listed, since nothing would wait for CI', () => {
    const env = { FACTORY_APP_ID: '1', FACTORY_APP_PRIVATE_KEY: 'k' };
    assert.throws(() => applyEnforceFlags(project('web'), { mode: 'enforce' }, env), /--ci-check NAME/);
    assert.doesNotThrow(() => applyEnforceFlags(project('web', { enforce: { ciChecks: ['test'] } }), { mode: 'enforce' }, env));
  });

  it('sets style, identity, merge method and replaces the CI list', () => {
    const p = applyEnforceFlags(project('web', { enforce: { ciChecks: ['old'] } }), {
      'enforce-style': 'reviews', identity: 'token', 'enforce-token-env': 'WEB_T', 'merge-method': 'merge', 'ci-check': ['test', 'lint'],
    }, {});
    assert.deepEqual(enforceSettings(p), { style: 'reviews', identity: 'token', appIdEnv: 'FACTORY_APP_ID', appKeyEnv: 'FACTORY_APP_PRIVATE_KEY', tokenEnv: 'WEB_T', mergeMethod: 'merge', ciChecks: ['test', 'lint'], revert: 'auto', revertWatchHours: 24 });
  });
});
