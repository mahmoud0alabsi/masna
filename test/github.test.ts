import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validateProject, type ProjectConfig } from '../src/config.ts';
import { GitHubHost } from '../src/hosts/github.ts';

function fakeGitHub(routes: Record<string, unknown>, seen: { url: string; auth?: string }[] = []) {
  return (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const key = u.pathname + (u.searchParams.get('page') && u.searchParams.get('page') !== '1' ? `?page=${u.searchParams.get('page')}` : '');
    seen.push({ url, auth: (init.headers as Record<string, string>).Authorization });
    if (!(key in routes)) return new Response('not found', { status: 404 });
    return Response.json(routes[key]);
  }) as unknown as typeof fetch;
}

describe('GitHub adapter', () => {
  it('builds facts from PR, files and checks, with a bearer token', async () => {
    const seen: { url: string; auth?: string }[] = [];
    const fetchFn = fakeGitHub(
      {
        '/repos/acme/web/pulls/7': {
          html_url: 'u', title: 'T', user: { login: 'bot', type: 'Bot' }, draft: false, state: 'open',
          merged_at: null, base: { ref: 'main', sha: 'b1' }, head: { sha: 'h1' }, created_at: 'c',
          labels: [{ name: 'agent' }], additions: 3, deletions: 1,
        },
        '/repos/acme/web/pulls/7/files': [{ filename: 'a.md', status: 'renamed', previous_filename: 'b.md', additions: 3, deletions: 1 }],
        '/repos/acme/web/commits/h1/check-runs': { check_runs: [{ status: 'completed', conclusion: 'success' }, { status: 'completed', conclusion: 'skipped' }] },
        '/repos/acme/web/commits/h1/status': { statuses: [{ state: 'success' }] },
      },
      seen,
    );
    const host = new GitHubHost({ apiUrl: 'https://api.github.com/', repo: 'acme/web', token: 'tkn', fetchFn });
    const f = await host.getPullRequest(7);
    assert.equal(f.author, 'bot');
    assert.equal(f.authorIsBot, true);
    assert.equal(f.checks, 'success');
    assert.deepEqual(f.labels, ['agent']);
    assert.equal(f.files[0].previousPath, 'b.md');
    assert.ok(seen.every((s) => s.auth === 'Bearer tkn'));
  });

  it('check state: any failure wins, then pending, none when empty', async () => {
    const mk = (runs: unknown[], statuses: unknown[]) =>
      new GitHubHost({
        apiUrl: 'https://x',
        repo: 'a/b',
        fetchFn: fakeGitHub({ '/repos/a/b/commits/s/check-runs': { check_runs: runs }, '/repos/a/b/commits/s/status': { statuses } }),
      }).getChecksState('s');
    assert.equal(await mk([{ status: 'completed', conclusion: 'success' }], [{ state: 'failure' }]), 'failure');
    assert.equal(await mk([{ status: 'in_progress' }], []), 'pending');
    assert.equal(await mk([], []), 'none');
  });

  it("the factory's own software-factory/gate check never counts as CI", async () => {
    const mk = (runs: unknown[], statuses: unknown[]) =>
      new GitHubHost({
        apiUrl: 'https://x',
        repo: 'a/b',
        fetchFn: fakeGitHub({ '/repos/a/b/commits/s/check-runs': { check_runs: runs }, '/repos/a/b/commits/s/status': { statuses } }),
      }).getChecksState('s');
    const ci = { name: 'test', status: 'completed', conclusion: 'success' };
    assert.equal(await mk([ci, { name: 'software-factory/gate', status: 'in_progress' }], []), 'success');
    assert.equal(await mk([ci, { name: 'software-factory/gate', status: 'completed', conclusion: 'failure' }], []), 'success');
    assert.equal(await mk([ci], [{ context: 'software-factory/gate', state: 'pending' }]), 'success');
    assert.equal(await mk([{ name: 'software-factory/gate', status: 'in_progress' }], []), 'none');
  });

  it('reads files at a ref and returns null when missing', async () => {
    const fetchFn = fakeGitHub({
      '/repos/a/b/contents/.factory/policy.yml': { type: 'file', content: Buffer.from('version: 1').toString('base64') },
    });
    const host = new GitHubHost({ apiUrl: 'https://x', repo: 'a/b', fetchFn });
    assert.equal(await host.readFile('main', '.factory/policy.yml'), 'version: 1');
    assert.equal(await host.readFile('main', 'missing.yml'), null);
  });

  it('paginates file lists past 100 entries', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({ filename: `f${i}`, status: 'added', additions: 1, deletions: 0 }));
    const fetchFn = fakeGitHub({
      '/repos/a/b/pulls/1': { html_url: 'u', title: 'T', user: { login: 'x', type: 'User' }, state: 'open', merged_at: null, base: { ref: 'main', sha: 'b' }, head: { sha: 'h' }, created_at: 'c', labels: [], additions: 101, deletions: 0 },
      '/repos/a/b/pulls/1/files': page1,
      '/repos/a/b/pulls/1/files?page=2': [{ filename: 'last', status: 'added', additions: 1, deletions: 0 }],
      '/repos/a/b/commits/h/check-runs': { check_runs: [] },
      '/repos/a/b/commits/h/status': { statuses: [] },
    });
    const f = await new GitHubHost({ apiUrl: 'https://x', repo: 'a/b', fetchFn }).getPullRequest(1);
    assert.equal(f.files.length, 101);
  });
});

describe('project config validation', () => {
  const base: ProjectConfig = { id: 'web', host: 'github', repo: 'acme/web', apiUrl: 'https://api.github.com', tokenEnv: 'WEB_GITHUB_TOKEN', policyPath: '.factory/policy.yml', advisoryChannel: 'comment', mode: 'observe' };
  it('accepts a valid project', () => assert.doesNotThrow(() => validateProject(base)));
  it('rejects bad ids, repos and token env names', () => {
    assert.throws(() => validateProject({ ...base, id: 'Web Site' }));
    assert.throws(() => validateProject({ ...base, repo: 'not-a-repo' }));
    assert.throws(() => validateProject({ ...base, tokenEnv: 'ghp_actualsecretvalue' }));
  });
  it('accepts enforce mode, and advisory mode with or without a write token (the factory\'s App can write instead)', () => {
    assert.doesNotThrow(() => validateProject({ ...base, mode: 'enforce' }));
    assert.doesNotThrow(() => validateProject({ ...base, mode: 'advisory' }));
    assert.doesNotThrow(() => validateProject({ ...base, mode: 'advisory', writeTokenEnv: 'WEB_FACTORY_WRITE_TOKEN' }));
    assert.throws(() => validateProject({ ...base, advisoryChannel: 'email' as any }), /advisory_channel/);
  });
});
