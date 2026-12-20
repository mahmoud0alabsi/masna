import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { parse } from 'yaml';

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const PAGES = ['README.md', 'CONTRIBUTING.md', ...fs.readdirSync(new URL('../docs/', import.meta.url)).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];

/** The anchor GitHub gives a heading. */
const slug = (h: string) => h.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');
const anchors = (text: string) => new Set([...text.replace(/```[\s\S]*?```/g, '').matchAll(/^#+ (.+)$/gm)].map((m) => slug(m[1]!)));

describe('docs links', () => {
  it('every relative link in the README and docs points to a real file and heading', () => {
    const broken: string[] = [];
    for (const page of PAGES) {
      const text = read(page);
      const links = [...text.matchAll(/\]\(([^)\s]+)\)|(?:href|src|srcset)="([^"]+)"/g)].map((m) => (m[1] ?? m[2])!);
      for (const link of links) {
        if (/^[a-z]+:/i.test(link)) continue;
        const [file, anchor] = link.split('#') as [string, string | undefined];
        const url = file ? new URL(file, new URL(`../${page}`, import.meta.url)) : new URL(`../${page}`, import.meta.url);
        if (!fs.existsSync(url)) broken.push(`${page}: ${link}`);
        else if (anchor && !anchors(fs.readFileSync(url, 'utf8')).has(anchor)) broken.push(`${page}: ${link}`);
      }
    }
    assert.deepEqual(broken, []);
  });
});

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
    assert.match(doc, /MASNA_APP_PRIVATE_KEY/);
    assert.match(doc, /masna kill on/);
    assert.doesNotMatch(doc, /-----BEGIN/);
  });

  it('the example masna.yml enforce block is valid and holds no secrets', () => {
    const text = read('examples/masna.yml');
    const enforce = parse(text).projects[0].enforce;
    assert.deepEqual(Object.keys(enforce).sort(), ['app_id_env', 'app_key_env', 'ci_checks', 'identity', 'merge_method', 'style']);
    assert.doesNotMatch(text, /gh[ps]_[A-Za-z0-9]{20,}|-----BEGIN/);
  });

  it('the merge gate page explains the post-merge watch and its settings', () => {
    const doc = read('docs/merge-gate.md');
    assert.match(doc, /## Post-merge watch/);
    assert.match(doc, /revert_watch_hours/);
    assert.match(doc, /masna reverts/);
    assert.doesNotMatch(doc, /next: proof of work/i);
  });

  it('no page says enforce is unavailable', () => {
    for (const page of PAGES) assert.doesNotMatch(read(page), /enforce`: Phase 3, not available/, page);
  });

  it('the example policy has a valid proof.screenshots block', async () => {
    const { parsePolicy } = await import('../src/policy.ts');
    const text = read('examples/policy.yml');
    assert.equal(parsePolicy(text).proof.screenshots, undefined, 'shipped turned off');
    const on = text.replace(/^# (proof:|  )/gm, '$1');
    const shots = parsePolicy(on).proof.screenshots;
    assert.ok(shots && shots.uiPaths.length && shots.port > 0);
    assert.match(read('docs/how-it-works.md'), /## Proof of work/);
  });
});

describe('dashboard docs and boundaries', () => {
  it('README says npm install builds the dashboard and CONTRIBUTING names dashboard:build', () => {
    assert.match(read('README.md'), /npm install[^\n]*builds the dashboard|builds the dashboard[^\n]*npm install/i);
    assert.match(read('CONTRIBUTING.md'), /npm run dashboard:build/);
  });

  it('the docs describe the dashboard at the root, with no old pages', () => {
    const usage = read('docs/usage.md');
    assert.match(usage, /`\/login`/);
    assert.match(usage, /old[^\n]*links?[^\n]*redirect/i);
    for (const page of PAGES) {
      assert.doesNotMatch(read(page), /\/app\/login|served at `\/app`|being built|replaces the pages below|The current pages/, page);
      assert.doesNotMatch(read(page), /a strict CSP allows no scripts/, page);
    }
  });

  it('a failed dashboard build does not fail npm install in a clone', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.match(pkg.scripts.prepare, /npm run dashboard:build\s*\|\|/);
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

  it('the usage page describes the new dashboard pages and the palette', () => {
    const r = read('docs/usage.md');
    assert.match(r, /⌘K|Ctrl\+K/);
    assert.match(r, /Dark, Light or System/i);
  });
});
