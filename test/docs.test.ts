import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { parse } from 'yaml';

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const SITE = 'site/src/content/docs/docs';
const SITE_URL = 'https://mahmoud0alabsi.github.io/masna/docs/';
const sitePages = (fs.readdirSync(new URL(`../${SITE}`, import.meta.url), { recursive: true }) as string[])
  .map((f) => f.replaceAll('\\', '/'))
  .filter((f) => /\.mdx?$/.test(f));
/** The file of each docs page, by its address under /docs/ (`guides/linear/`; the overview is ``). */
const byAddress = new Map(sitePages.map((f) => [f.replace(/\.mdx?$/, '').replace(/^index$/, '').replace(/(.)$/, '$1/'), `${SITE}/${f}`]));
const PAGES = ['README.md', 'CONTRIBUTING.md', ...fs.readdirSync(new URL('../docs/', import.meta.url)).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`), ...byAddress.values()];

/** The anchor GitHub and the docs site give a heading. */
const slug = (h: string) => h.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');
const anchors = (text: string) => new Set([...text.replace(/```[\s\S]*?```/g, '').matchAll(/^#+ (.+)$/gm)].map((m) => slug(m[1]!)));
const linksIn = (text: string) => [...text.matchAll(/\]\(([^)\s]+)\)|(?:href|src|srcset)="([^"]+)"/g)].map((m) => (m[1] ?? m[2])!);

/** Whether an address under /docs/ (with or without #heading) is a page, and has that heading. */
const onSite = (address: string) => {
  const [page, anchor] = address.split('#') as [string, string | undefined];
  const file = byAddress.get(page);
  return !!file && (!anchor || anchors(read(file)).has(anchor));
};

describe('docs links', () => {
  it('every link in the README, docs/ and the docs site points to a real file or page, and heading', () => {
    const broken: string[] = [];
    const inSite = new Map([...byAddress].map(([address, file]) => [file, address]));
    for (const page of PAGES) {
      for (const link of linksIn(read(page))) {
        if (link.startsWith(SITE_URL)) {
          if (!onSite(link.slice(SITE_URL.length))) broken.push(`${page}: ${link}`);
          continue;
        }
        if (/^[a-z]+:/i.test(link)) continue;
        const address = inSite.get(page);
        if (address !== undefined) {
          // A link on the site is relative to the page's address. /media/ holds the pictures from docs/.
          const to = new URL(link, `https://site/docs/${address}`);
          const picture = to.pathname.match(/^\/media\/((?:figures|screenshots)\/.+)$/)?.[1];
          const fine = picture ? fs.existsSync(new URL(`../docs/${picture}`, import.meta.url)) : to.pathname.startsWith('/docs/') && onSite(to.pathname.slice(6) + to.hash);
          if (!fine) broken.push(`${page}: ${link}`);
          continue;
        }
        const [file, anchor] = link.split('#') as [string, string | undefined];
        const url = file ? new URL(file, new URL(`../${page}`, import.meta.url)) : new URL(`../${page}`, import.meta.url);
        if (!fs.existsSync(url)) broken.push(`${page}: ${link}`);
        else if (anchor && !anchors(fs.readFileSync(url, 'utf8')).has(anchor)) broken.push(`${page}: ${link}`);
      }
    }
    assert.deepEqual(broken, []);
  });

  it('the line, the overview and the engine link to pages that exist', async () => {
    const { stations } = await import('../site/src/data/docs.ts');
    const overview = read('site/src/components/docs/Overview.astro');
    const addresses = [
      ...stations.map((s) => s.href),
      ...stations.flatMap((s) => s.pages.map((p) => `${p}/`)),
      ...[...overview.matchAll(/(?:href: |^ {2}\[)"([^"]+)"/gm)].map((m) => m[1]!),
      ...[...read('src/cli-enforce.ts').matchAll(/masna\/docs\/([\w/#-]+)/g)].map((m) => m[1]!),
    ];
    assert.ok(addresses.length > 20);
    assert.deepEqual(addresses.filter((a) => !onSite(a)), []);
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
    const doc = read(`${SITE}/guides/github-app-by-hand.md`);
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

  it('the auto-merge page explains the post-merge watch and its settings', () => {
    const doc = read(`${SITE}/guides/auto-merge.md`);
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
    assert.match(read(`${SITE}/concepts/how-a-task-runs.md`), /## Proof of work/);
  });
});

describe('dashboard docs and boundaries', () => {
  it('README and CONTRIBUTING say to build the dashboard in a clone', () => {
    assert.match(read('README.md'), /npm install\nnpm run dashboard:build/);
    assert.match(read('CONTRIBUTING.md'), /npm run dashboard:build/);
  });

  it('the docs describe the dashboard at the root, with no old pages', () => {
    const usage = read(`${SITE}/concepts/review.md`);
    assert.match(usage, /`\/login`/);
    assert.match(usage, /old[^\n]*links?[^\n]*redirect/i);
    for (const page of PAGES) {
      assert.doesNotMatch(read(page), /\/app\/login|served at `\/app`|being built|replaces the pages below|The current pages/, page);
      assert.doesNotMatch(read(page), /a strict CSP allows no scripts/, page);
    }
  });

  it('installing runs no scripts, so npm i -g shows no install-scripts warning', () => {
    const pkg = JSON.parse(read('package.json'));
    for (const s of ['preinstall', 'install', 'postinstall', 'prepare']) assert.equal(pkg.scripts[s], undefined, s);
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
    const r = read(`${SITE}/concepts/review.md`);
    assert.match(r, /⌘K|Ctrl\+K/);
    assert.match(r, /Dark, Light or System/i);
  });
});
