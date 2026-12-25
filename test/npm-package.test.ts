import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { defaultHome } from '../src/names.ts';
import { PACKAGE, compareVersions, installKind, latestVersion, updateCheckWanted, updateMessage } from '../src/update-check.ts';

const root = path.join(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

describe('npm package', () => {
  it('is publishable and ships only what masna needs', () => {
    assert.equal(pkg.private, undefined);
    assert.equal(pkg.publishConfig.access, 'public', 'npm publishes scoped packages as private otherwise');
    assert.equal(pkg.name, PACKAGE, 'the update check asks for the package that is published');
    assert.equal(pkg.bin.masna, './bin/masna');
    for (const f of ['bin/', 'dist/', 'dashboard/out/', 'examples/policy.yml', 'LICENSE']) assert.ok(pkg.files.includes(f), f);
    for (const f of pkg.files) assert.doesNotMatch(f, /^(src|test|docs|site|scripts)\b/);
    assert.equal(pkg.scripts.prepack, 'npm run build');
  });

  it('never builds the dashboard on a user install (no prepare or postinstall)', () => {
    assert.equal(pkg.scripts.postinstall, undefined);
    assert.equal(pkg.scripts.prepare, undefined);
  });

  it('bin/masna runs the sources in a clone, through a symlink too', { skip: process.platform === 'win32' }, () => {
    const link = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'masna-bin-')), 'masna');
    fs.symlinkSync(path.join(root, 'bin', 'masna'), link);
    assert.equal(execFileSync(link, ['--version'], { encoding: 'utf8' }).trim(), `masna ${pkg.version}`);
  });

  it('the release workflow stages with trusted publishing, not a token, so nothing goes live unapproved', () => {
    const wf = fs.readFileSync(path.join(root, '.github', 'workflows', 'release.yml'), 'utf8');
    assert.match(wf, /id-token: write/);
    assert.match(wf, /npm run pack:check/);
    assert.doesNotMatch(wf, /npm publish/);
    assert.ok(wf.includes(`npm stage publish "${pkg.name.replace(/^@/, '').replace('/', '-')}-$v.tgz"`));
    assert.doesNotMatch(wf, /NPM_TOKEN/);
  });
});

describe('Masna home', () => {
  const none = { homedir: '/home/me', exists: () => false };
  it('MASNA_HOME wins', () => {
    assert.equal(defaultHome({ MASNA_HOME: 'h' }, '/work', none), path.resolve('/work/h'));
  });
  it('keeps a ./.masna that is already there', () => {
    const at = path.resolve('/work/.masna');
    assert.equal(defaultHome({}, '/work', { homedir: '/home/me', exists: (p) => p === at }), at);
  });
  it('is ~/.masna otherwise, from any folder', () => {
    assert.equal(defaultHome({}, '/anywhere', none), path.join('/home/me', '.masna'));
  });
});

describe('update check', () => {
  it('compares versions', () => {
    assert.equal(compareVersions('0.2.0', '0.1.9'), 1);
    assert.equal(compareVersions('0.1.0', '0.1.0-abc123'), 0);
    assert.equal(compareVersions('v1.0.0', '1.0.1'), -1);
  });

  it('says how to update for each kind of install', () => {
    assert.match(updateMessage('0.1.0', '0.2.0', 'npm')!, /Masna 0\.2\.0 is out \(you have 0\.1\.0\)\. Update: npm update -g @masna-dev\/cli$/);
    assert.match(updateMessage('0.1.0', '0.2.0', 'docker')!, /docker compose pull/);
    assert.match(updateMessage('0.1.0', '0.2.0', 'clone')!, /git pull/);
    assert.equal(updateMessage('0.2.0', '0.2.0', 'npm'), null);
    assert.equal(updateMessage('0.3.0', '0.2.0', 'npm'), null);
    assert.equal(updateMessage('0.1.0', null, 'npm'), null);
  });

  it('knows how it was installed', () => {
    assert.equal(installKind({ MASNA_IN_CONTAINER: '1' }, 'file:///x/dist/update-check.js'), 'docker');
    assert.equal(installKind({}, 'file:///x/src/update-check.ts'), 'clone');
    assert.equal(installKind({}, 'file:///x/dist/update-check.js'), 'npm');
  });

  it('only runs for a person at a terminal', () => {
    assert.equal(updateCheckWanted({ tty: true, env: {} }), true);
    assert.equal(updateCheckWanted({ tty: false, env: {} }), false);
    assert.equal(updateCheckWanted({ tty: true, json: true, env: {} }), false);
    assert.equal(updateCheckWanted({ tty: true, env: { CI: 'true' } }), false);
    assert.equal(updateCheckWanted({ tty: true, env: { MASNA_NO_UPDATE_CHECK: '1' } }), false);
  });

  it('asks the registry at most once a day, and never throws', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'masna-update-'));
    let calls = 0;
    const fetch = async (url: string) => {
      calls++;
      assert.equal(url, 'https://registry.npmjs.org/@masna-dev%2Fcli/latest');
      return { ok: true, json: async () => ({ version: '0.4.0' }) };
    };
    assert.equal(await latestVersion(home, { now: 1000, fetch }), '0.4.0');
    assert.equal(await latestVersion(home, { now: 2000, fetch }), '0.4.0');
    assert.equal(calls, 1);
    assert.equal(await latestVersion(home, { now: 1000 + 25 * 3600 * 1000, fetch }), '0.4.0');
    assert.equal(calls, 2);
    const offline = async () => {
      throw new Error('offline');
    };
    assert.equal(await latestVersion(fs.mkdtempSync(path.join(os.tmpdir(), 'masna-update-')), { fetch: offline }), null);
  });
});
