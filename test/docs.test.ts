import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { parse } from 'yaml';

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('setup docs', () => {
  it('the App manifest asks for exactly the permissions and events doctor checks', () => {
    const m = JSON.parse(read('examples/github-app-manifest.json'));
    assert.deepEqual(m.default_permissions, {
      checks: 'write',
      statuses: 'write',
      contents: 'write',
      pull_requests: 'write',
      administration: 'read',
      members: 'read',
      metadata: 'read',
      actions: 'write',
    });
    for (const e of ['pull_request', 'pull_request_review', 'check_run', 'check_suite', 'status', 'push', 'merge_group']) assert.ok(m.default_events.includes(e), e);
    assert.equal(m.public, false);
  });

  it('the setup doc covers the emergency bypass and never shows a key', () => {
    const doc = read('docs/github-app.md');
    assert.match(doc, /bypass/i);
    assert.match(doc, /FACTORY_APP_PRIVATE_KEY/);
    assert.match(doc, /factory kill on/);
    assert.doesNotMatch(doc, /-----BEGIN/);
  });

  it('the example factory.yml enforce block is valid and holds no secrets', () => {
    const text = read('examples/factory.yml');
    const enforce = parse(text).projects[0].enforce;
    assert.deepEqual(Object.keys(enforce).sort(), ['app_id_env', 'app_key_env', 'ci_checks', 'identity', 'merge_method', 'style']);
    assert.doesNotMatch(text, /gh[ps]_[A-Za-z0-9]{20,}|-----BEGIN/);
  });

  it('the README explains the post-merge watch and its settings', () => {
    const readme = read('README.md');
    assert.match(readme, /## Post-merge watch/);
    assert.match(readme, /revert_watch_hours/);
    assert.match(readme, /factory reverts/);
    assert.doesNotMatch(readme, /next: proof of work/i);
  });

  it('the README no longer says enforce is unavailable', () => {
    assert.doesNotMatch(read('README.md'), /enforce`: Phase 3, not available/);
  });

  it('the example policy has a valid proof.screenshots block', async () => {
    const { parsePolicy } = await import('../src/policy.ts');
    const text = read('examples/policy.yml');
    assert.equal(parsePolicy(text).proof.screenshots, undefined, 'shipped turned off');
    const on = text.replace(/^# (proof:|  )/gm, '$1');
    const shots = parsePolicy(on).proof.screenshots;
    assert.ok(shots && shots.uiPaths.length && shots.port > 0);
    assert.match(read('README.md'), /## Proof of work/);
  });
});

describe('dashboard docs and boundaries', () => {
  it('README says npm install builds the dashboard and names dashboard:build', () => {
    const readme = read('README.md');
    assert.match(readme, /npm install[^\n]*builds the dashboard|builds the dashboard[^\n]*npm install/i);
    assert.match(readme, /npm run dashboard:build/);
  });

  it('README describes the dashboard at the root, with no old pages', () => {
    const readme = read('README.md');
    assert.match(readme, /`\/login`/);
    assert.doesNotMatch(readme, /\/app\/login|served at `\/app`|being built|replaces the pages below|The current pages/);
    assert.match(readme, /old[^\n]*links?[^\n]*redirect/i);
    assert.doesNotMatch(readme, /a strict CSP allows no scripts/);
  });

  it('a failed dashboard build does not fail npm install', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.match(pkg.scripts.postinstall, /npm run dashboard:build\s*\|\|/);
  });

  it('no file path is taken from a URL pathname (it stays percent-encoded, so a space breaks it)', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(rel);
        else if (rel.endsWith('.ts') && /import\.meta\.url\)\.pathname/.test(read(rel))) offenders.push(rel);
      }
    };
    walk('src');
    assert.deepEqual(offenders, []);
  });

  it('the engine never imports from dashboard/', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(rel);
        else if (/\.ts$/.test(e.name) && /from\s+['"][^'"]*dashboard\//.test(read(rel))) offenders.push(rel);
      }
    };
    walk('src');
    walk('test');
    assert.deepEqual(offenders, []);
  });

  it('README describes the new dashboard pages and the palette', () => {
    const r = read('README.md');
    assert.match(r, /⌘K|Ctrl\+K/);
    assert.match(r, /Dark, Light or System/i);
  });
});
