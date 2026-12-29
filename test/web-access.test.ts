import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { codexDomains, DOCS_ONLY, GITHUB_OWNERS, officialPage, officialPagesHook, sitesOf, TRUSTED_SITES, webNote } from '../src/agents/web.ts';
import { checkSetting, resolveWorkflow } from '../src/workflow/workflow.ts';

const ok = (u: string) => officialPage(u, GITHUB_OWNERS);

describe('official pages a site name cannot tell', () => {
  it('allows releases and files of official organisations, and Docker official images', () => {
    for (const u of [
      'https://github.com/actions/checkout/releases', 'https://github.com/actions/setup-node/releases/tag/v6.0.0', 'https://github.com/docker/build-push-action',
      'https://github.com/Actions/cache/blob/main/README.md', 'https://raw.githubusercontent.com/actions/checkout/v5/action.yml',
      'https://hub.docker.com/_/postgres', 'https://hub.docker.com/v2/repositories/library/redis/tags?page_size=5',
    ]) assert.equal(ok(u), true, u);
  });
  it('refuses what anyone can write: other people, issues, pull requests, commits by hash', () => {
    for (const u of [
      'https://github.com/someone/thing/releases', 'https://github.com/actions/checkout/issues/1', 'https://github.com/actions/checkout/pull/2',
      'https://github.com/actions/checkout/discussions', 'https://github.com/actions/checkout/wiki', 'https://github.com/actions/checkout/commit/abc1234',
      'https://github.com/actions/checkout/blob/0123456789abcdef0123456789abcdef01234567/x', 'https://github.com/actions/checkout/blob/refs/pull/1/head/x',
      'https://raw.githubusercontent.com/actions/checkout/abc1234/action.yml', 'https://raw.githubusercontent.com/someone/x/main/y',
      'https://github.com/actions/../someone/thing', 'https://github.com/actions%2f..%2fsomeone/x', 'https://github.com.evil.example/actions/x',
      'https://raw.githubusercontent.com/actions/checkout/pull/1/head/x', 'https://raw.githubusercontent.com/actions/checkout/%72efs/pull/1/head/x',
      'https://github.com/actions/checkout//pull/1', 'https://raw.githubusercontent.com/actions/checkout/%38ade135/x',
      'https://someone@github.com/actions/x', 'https://github.com:8443/actions/x', 'https://hub.docker.com/r/someone/image', 'file:///etc/passwd', 'nonsense',
    ]) assert.equal(ok(u), false, u);
  });
  it('opens only the documentation of a site others write on too', () => {
    const at = (u: string) => officialPage(u, GITHUB_OWNERS, DOCS_ONLY);
    assert.equal(at('https://www.postgresql.org/docs/18/sql.html'), true);
    assert.equal(at('https://www.postgresql.org/message-id/abc'), false);
    assert.equal(at('https://www.mongodb.com/community/forums/t/1'), false);
    assert.ok(!sitesOf(undefined).includes('www.postgresql.org'));
  });
  it('runs as Claude Code\'s hook: allow for an official page, silence otherwise', () => {
    const run = (url: string) => execSync(officialPagesHook(), { input: JSON.stringify({ tool_name: 'WebFetch', tool_input: { url } }) }).toString();
    assert.equal(JSON.parse(run('https://github.com/actions/checkout/releases')).hookSpecificOutput.permissionDecision, 'allow');
    assert.equal(run('https://github.com/someone/thing'), '');
    assert.equal(JSON.parse(run('https://www.postgresql.org/message-id/abc')).hookSpecificOutput.permissionDecision, 'deny');
  });
});

describe('a project\'s web settings', () => {
  it('adds its sites to the trusted ones, and tells the agent what it may open', () => {
    assert.deepEqual(sitesOf({ any: false, sites: ['docs.acme.dev'] }).slice(-1), ['docs.acme.dev']);
    assert.match(webNote({ any: false, sites: ['docs.acme.dev'] }, true), /docs\.acme\.dev[\s\S]*official GitHub/);
    assert.doesNotMatch(webNote(undefined, false), /GitHub organisations/);
    assert.equal(webNote({ any: true, sites: [] }, true), '');
    assert.ok(TRUSTED_SITES.every((s) => !/(^|\.)(github\.io|vercel\.app|netlify\.app|pages\.dev)$/.test(s) || s === 'esbuild.github.io'));
  });
  it('gives Codex no more domains than it takes, with the project\'s own and some of every group', () => {
    const d = codexDomains({ any: false, sites: ['*.acme.dev'] });
    assert.equal(d.length, 100);
    for (const s of ['acme.dev', 'pypi.org', 'www.npmjs.com', 'go.dev', 'www.postgresql.org', 'docs.docker.com']) assert.ok(d.includes(s), s);
  });
  it('takes site names and *.names, and refuses one that would mean every site', () => {
    assert.deepEqual(checkSetting('webSites', 'Docs.Acme.dev, *.acme.dev docs.acme.dev'), ['docs.acme.dev', '*.acme.dev']);
    for (const bad of ['*', '*.com', '*doc*', 'https://acme.dev', 'acme.dev/docs']) assert.throws(() => checkSetting('webSites', bad), /web_sites must be/, bad);
    assert.equal(checkSetting('webAccess', 'any'), 'any');
    assert.throws(() => checkSetting('webAccess', 'all'), /trusted or any/);
    assert.equal(resolveWorkflow(undefined).settings.webAccess, 'trusted');
  });
});
