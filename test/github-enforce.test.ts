import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { AppTokens, appJwt, readPem } from '../src/hosts/github-app.ts';
import { enforceClientFor } from '../src/hosts/github-enforce.ts';
import { project } from './helpers.ts';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();

interface Call { method: string; path: string; body: any; auth?: string }
/** routes: "METHOD /path" → [status, body] or a function of the parsed body. */
function fakeFetch(routes: Record<string, [number, unknown] | ((body: any) => [number, unknown])>, calls: Call[] = []) {
  return (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: u.pathname, body, auth: (init.headers as Record<string, string>)?.Authorization });
    const r = routes[`${method} ${u.pathname}${u.search}`] ?? routes[`${method} ${u.pathname}`];
    if (!r) return new Response('not found', { status: 404 });
    const [status, out] = typeof r === 'function' ? r(body) : r;
    return typeof out === 'string' ? new Response(out, { status }) : Response.json(out, { status });
  }) as unknown as typeof fetch;
}

const appRoutes = {
  'GET /repos/acme/web/installation': [200, { id: 55 }] as [number, unknown],
  'POST /app/installations/55/access_tokens': [201, { token: 'inst-1', expires_at: new Date(Date.now() + 3600_000).toISOString() }] as [number, unknown],
  'GET /app': [200, { slug: 'software-factory', id: 42 }] as [number, unknown],
};
const appEnv = { FACTORY_APP_ID: '42', FACTORY_APP_PRIVATE_KEY: PEM };

describe('GitHub App auth', () => {
  it('appJwt signs RS256 with the right claims', () => {
    const jwt = appJwt('42', PEM, 1_000_000);
    const [h, p, sig] = jwt.split('.');
    assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url').toString()), { alg: 'RS256', typ: 'JWT' });
    assert.deepEqual(JSON.parse(Buffer.from(p, 'base64url').toString()), { iat: 999_940, exp: 1_000_540, iss: '42' });
    assert.ok(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(sig, 'base64url')));
  });

  it('readPem accepts contents or a path', () => {
    assert.equal(readPem(PEM), PEM);
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pem-')), 'key.pem');
    fs.writeFileSync(f, PEM);
    assert.equal(readPem(f), PEM);
  });

  it('installation token is cached until near expiry', async () => {
    const calls: Call[] = [];
    let now = Date.now();
    const t = new AppTokens({ apiUrl: 'https://api.github.com', appId: '42', pem: PEM, fetch: fakeFetch(appRoutes, calls), now: () => now });
    assert.equal(await t.token('acme/web'), 'inst-1');
    assert.equal(await t.token('acme/web'), 'inst-1');
    assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
    assert.match(calls[0].auth!, /^Bearer ey/);
    now += 56 * 60_000;
    await t.token('acme/web');
    assert.equal(calls.filter((c) => c.method === 'POST').length, 2, 'refreshed within 5 minutes of expiry');
  });
});

describe('enforce client', () => {
  const pending = { state: 'pending' as const, title: 'needs approval from sara', summary: 's', auto: false };
  const success = { state: 'success' as const, title: 'auto-merge: low risk, tier enabled', summary: 's', auto: true };

  it('app identity posts a check run', async () => {
    const calls: Call[] = [];
    const c = enforceClientFor(project('web', { enforce: {} }), appEnv, fakeFetch({ ...appRoutes, 'POST /repos/acme/web/check-runs': [201, { id: 9 }] }, calls));
    assert.equal(await c.postCheck('abc', pending, 'http://dash'), '9');
    await c.postCheck('abc', success);
    const posts = calls.filter((x) => x.path.endsWith('/check-runs'));
    assert.deepEqual({ ...posts[0].body, output: undefined }, { name: 'software-factory/gate', head_sha: 'abc', status: 'in_progress', details_url: 'http://dash', output: undefined });
    assert.equal(posts[0].body.output.title, 'needs approval from sara');
    assert.equal(posts[1].body.status, 'completed');
    assert.equal(posts[1].body.conclusion, 'success');
    assert.equal(posts[1].auth, 'Bearer inst-1');
    assert.equal(await c.login(), 'software-factory[bot]');
    assert.equal(await c.appId(), 42);
  });

  it('token identity posts a commit status', async () => {
    const calls: Call[] = [];
    const c = enforceClientFor(project('web', { enforce: { identity: 'token', tokenEnv: 'T' } }), { T: 'tok' }, fakeFetch({ 'POST /repos/acme/web/statuses/abc': [201, {}], 'GET /user': [200, { login: 'ci-user' }] }, calls));
    await c.postCheck('abc', pending);
    assert.deepEqual(calls[0].body, { state: 'pending', context: 'software-factory/gate', description: 'needs approval from sara' });
    assert.equal(calls[0].auth, 'Bearer tok');
    assert.equal(await c.login(), 'ci-user');
    assert.equal(await c.appId(), null);
  });

  it('merge sends the judged sha and reports 409 as not merged', async () => {
    const calls: Call[] = [];
    const c = enforceClientFor(project('web', { enforce: { identity: 'token', tokenEnv: 'T' } }), { T: 'tok' }, fakeFetch({
      'PUT /repos/acme/web/pulls/7/merge': (b) => (b.sha === 'abc' ? [200, { merged: true, message: 'ok' }] : [409, { message: 'Head branch was modified' }]),
    }, calls));
    assert.deepEqual(await c.merge(7, 'abc', 'squash'), { merged: true, message: 'ok' });
    assert.deepEqual(calls[0].body, { sha: 'abc', merge_method: 'squash' });
    const r = await c.merge(7, 'old', 'squash');
    assert.equal(r.merged, false);
    assert.match(r.message, /modified/);
  });

  it('enableAutoMerge passes expectedHeadOid', async () => {
    const calls: Call[] = [];
    const c = enforceClientFor(project('web', { enforce: { identity: 'token', tokenEnv: 'T' } }), { T: 'tok' }, fakeFetch({ 'POST /graphql': [200, { data: {} }] }, calls));
    await c.enableAutoMerge('PR_1', 'rebase', 'abc');
    assert.match(calls[0].body.query, /enablePullRequestAutoMerge/);
    assert.deepEqual(calls[0].body.variables, { id: 'PR_1', method: 'REBASE', oid: 'abc' });
  });

  it('GitHub Enterprise Server sends GraphQL next to /api/v3', async () => {
    const urls: string[] = [];
    const f = (async (url: string) => (urls.push(url), Response.json({ data: {} }))) as unknown as typeof fetch;
    const c = enforceClientFor(project('web', { apiUrl: 'https://ghe.acme.com/api/v3', enforce: { identity: 'token', tokenEnv: 'T' } }), { T: 'tok' }, f);
    await c.dequeue('PR_1');
    assert.deepEqual(urls, ['https://ghe.acme.com/api/graphql']);
  });

  it('GraphQL errors are thrown', async () => {
    const c = enforceClientFor(project('web', { enforce: { identity: 'token', tokenEnv: 'T' } }), { T: 'tok' }, fakeFetch({ 'POST /graphql': [200, { errors: [{ message: 'Pull request is not mergeable' }] }] }));
    await assert.rejects(() => c.enqueue('PR_1', 'abc'), /not mergeable/);
  });

  it('branchRules reads rulesets and survives a 403 on classic protection', async () => {
    const c = enforceClientFor(project('web', { enforce: { identity: 'token', tokenEnv: 'T' } }), { T: 'tok' }, fakeFetch({
      'GET /repos/acme/web/rules/branches/main': [200, [
        { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: 'software-factory/gate', integration_id: 42 }] } },
        { type: 'pull_request', parameters: { required_approving_review_count: 0 } },
        { type: 'merge_queue', parameters: {} },
      ]],
      'GET /repos/acme/web/branches/main/protection': [403, { message: 'Resource not accessible by integration' }],
      'GET /repos/acme/web': [200, { allow_auto_merge: true }],
    }));
    assert.deepEqual(await c.branchRules('main'), {
      requiredChecks: [{ context: 'software-factory/gate', appId: 42 }], requiredReviews: 0, strict: true, mergeQueue: true, allowAutoMerge: true, readable: { classic: false },
    });
  });

  it('branchRules reads no rules when the plan has none (rulesets and protection both 403 on a free private repo)', async () => {
    const c = enforceClientFor(project('web', { enforce: { identity: 'token', tokenEnv: 'T' } }), { T: 'tok' }, fakeFetch({
      'GET /repos/acme/web/rules/branches/main': [403, { message: 'Upgrade to GitHub Pro or make this repository public to enable this feature.' }],
      'GET /repos/acme/web/branches/main/protection': [403, { message: 'Upgrade to GitHub Pro or make this repository public to enable this feature.' }],
      'GET /repos/acme/web': [200, { allow_auto_merge: false }],
    }));
    const r = await c.branchRules('main');
    assert.deepEqual(r.requiredChecks, []);
    assert.equal(r.requiredReviews, 0);
  });

  it('branchRules merges classic protection', async () => {
    const c = enforceClientFor(project('web', { enforce: { identity: 'token', tokenEnv: 'T' } }), { T: 'tok' }, fakeFetch({
      'GET /repos/acme/web/rules/branches/main': [200, []],
      'GET /repos/acme/web/branches/main/protection': [200, { required_status_checks: { strict: false, checks: [{ context: 'test', app_id: null }] }, required_pull_request_reviews: { required_approving_review_count: 2 } }],
      'GET /repos/acme/web': [200, { allow_auto_merge: false }],
    }));
    const r = await c.branchRules('main');
    assert.deepEqual(r.requiredChecks, [{ context: 'test', appId: null }]);
    assert.equal(r.requiredReviews, 2);
    assert.equal(r.readable.classic, true);
  });

  it('reads reviews, write access and PR mergeability', async () => {
    const c = enforceClientFor(project('web', { enforce: { identity: 'token', tokenEnv: 'T' } }), { T: 'tok' }, fakeFetch({
      'GET /repos/acme/web/pulls/7/reviews': [200, [{ user: { login: 'ann', type: 'User' }, state: 'APPROVED', commit_id: 'abc', submitted_at: 't' }]],
      'GET /repos/acme/web/collaborators/ann/permission': [200, { permission: 'write' }],
      'GET /repos/acme/web/collaborators/zed/permission': [200, { permission: 'read' }],
      'GET /repos/acme/web/pulls/7': [200, { mergeable: true, mergeable_state: 'behind', node_id: 'PR_7', head: { sha: 'abc', repo: { full_name: 'fork/web' } } }],
    }));
    assert.deepEqual(await c.reviews(7), [{ user: 'ann', state: 'APPROVED', commitId: 'abc', submittedAt: 't', isBot: false }]);
    assert.equal(await c.canWrite('ann'), true);
    assert.equal(await c.canWrite('zed'), false);
    assert.equal(await c.canWrite('nobody'), false, '404 is no access');
    assert.deepEqual(await c.mergeable(7), { mergeable: true, behind: true, nodeId: 'PR_7', fromFork: true, headSha: 'abc' });
  });

  it('enforceClientFor names the missing env var', () => {
    assert.throws(() => enforceClientFor(project('web'), {}), /FACTORY_APP_ID is not set/);
    assert.throws(() => enforceClientFor(project('web', { enforce: { identity: 'token', tokenEnv: 'T' } }), {}), /T is not set/);
  });
});

describe('carrying an approval across the factory\'s branch update', () => {
  // X = approved head, B = base tip merged in, M = the new head (parents X, B).
  const routes = (o: { parents?: string[]; baseStatus?: string; fromX?: string[]; fromB?: string[] }) =>
    fakeFetch({
      'GET /repos/acme/web/commits/M': [200, { parents: (o.parents ?? ['X', 'B']).map((sha) => ({ sha })) }],
      'GET /repos/acme/web/compare/main...B': [200, { status: o.baseStatus ?? 'identical', files: [] }],
      'GET /repos/acme/web/compare/X...M': [200, { status: 'ahead', files: (o.fromX ?? ['README.md']).map((filename) => ({ filename })) }],
      'GET /repos/acme/web/compare/B...M': [200, { status: 'ahead', files: (o.fromB ?? ['src/a.ts']).map((filename) => ({ filename })) }],
    });
  const c = (f: typeof fetch) => enforceClientFor(project('web', { enforce: { identity: 'token', tokenEnv: 'T' } }), { T: 'tok' }, f);

  it('a clean merge of the default branch carries the approval', async () => {
    assert.equal(await c(routes({})).baseOnlyUpdate('X', 'M', 'main'), true);
    assert.equal(await c(routes({ baseStatus: 'behind' })).baseOnlyUpdate('X', 'M', 'main'), true);
  });
  it('a merge of some other branch does not', async () => {
    assert.equal(await c(routes({ baseStatus: 'ahead' })).baseOnlyUpdate('X', 'M', 'main'), false);
    assert.equal(await c(routes({ baseStatus: 'diverged' })).baseOnlyUpdate('X', 'M', 'main'), false);
  });
  it('a merge commit that also edits a file (differs from both sides) does not', async () => {
    assert.equal(await c(routes({ fromX: ['README.md', 'src/a.ts'], fromB: ['src/a.ts'] })).baseOnlyUpdate('X', 'M', 'main'), false);
  });
  it('the wrong first parent, or not a merge, does not', async () => {
    assert.equal(await c(routes({ parents: ['Y', 'B'] })).baseOnlyUpdate('X', 'M', 'main'), false);
    assert.equal(await c(routes({ parents: ['X'] })).baseOnlyUpdate('X', 'M', 'main'), false);
  });
  it('a compare too large to list fails closed', async () => {
    const many = Array.from({ length: 300 }, (_, i) => `f${i}`);
    assert.equal(await c(routes({ fromX: many })).baseOnlyUpdate('X', 'M', 'main'), false);
  });
});

describe('client: tokens and paging', () => {
  it('the App installation token is reused across clients for the same App', async () => {
    const calls: Call[] = [];
    const f = fakeFetch({ ...appRoutes, 'POST /repos/acme/web/check-runs': [201, { id: 9 }] }, calls);
    const p = project('web', { enforce: {} });
    const result = { state: 'pending' as const, title: 't', summary: 's', auto: false };
    await enforceClientFor(p, appEnv, f).postCheck('abc', result);
    await enforceClientFor(p, appEnv, f).postCheck('abc', result);
    assert.equal(calls.filter((c) => c.path === '/app/installations/55/access_tokens').length, 1);
  });

  it('actionsWrite reads the App installation permissions; a token cannot tell', async () => {
    const p = project('web', { enforce: {} });
    const withActions = fakeFetch({ ...appRoutes, 'GET /repos/acme/web/installation': [200, { id: 55, permissions: { actions: 'write', checks: 'write' } }] }, []);
    assert.equal(await enforceClientFor(p, appEnv, withActions).actionsWrite(), true);
    const without = fakeFetch({ ...appRoutes, 'GET /repos/acme/web/installation': [200, { id: 55, permissions: { checks: 'write' } }] }, []);
    assert.equal(await enforceClientFor(p, appEnv, without).actionsWrite(), false);
    const tp = project('web', { enforce: { identity: 'token', tokenEnv: 'T' } });
    assert.equal(await enforceClientFor(tp, { T: 'x' }, fakeFetch({}, [])).actionsWrite(), null);
  });

  it('reads every page of reviews', async () => {
    const page = (n: number, from: number) => Array.from({ length: n }, (_, i) => ({ user: { login: `u${from + i}`, type: 'User' }, state: 'COMMENTED', commit_id: 'abc', submitted_at: '1' }));
    const f = fakeFetch({
      'GET /repos/acme/web/pulls/7/reviews?per_page=100&page=1': [200, page(100, 0)],
      'GET /repos/acme/web/pulls/7/reviews?per_page=100&page=2': [200, [...page(1, 100).map((r) => ({ ...r, state: 'CHANGES_REQUESTED' }))]],
    });
    const c = enforceClientFor(project('web', { enforce: { identity: 'token', tokenEnv: 'T' } }), { T: 'tok' }, f);
    const reviews = await c.reviews(7);
    assert.equal(reviews.length, 101);
    assert.equal(reviews.at(-1)!.state, 'CHANGES_REQUESTED');
  });
});

describe('enforce client: post-merge reverts', () => {
  const tok = (routes: Parameters<typeof fakeFetch>[0], calls: Call[] = []) =>
    enforceClientFor(project('web', { enforce: { identity: 'token', tokenEnv: 'T' } }), { T: 'tok' }, fakeFetch(routes, calls));

  it('re-running failed jobs posts to the run, and a missing permission is false, not an error', async () => {
    const calls: Call[] = [];
    assert.equal(await tok({ 'POST /repos/acme/web/actions/runs/77/rerun-failed-jobs': [201, {}] }, calls).rerunFailedJobs(77), true);
    assert.equal(calls[0].path, '/repos/acme/web/actions/runs/77/rerun-failed-jobs');
    assert.equal(await tok({ 'POST /repos/acme/web/actions/runs/77/rerun-failed-jobs': [403, { message: 'Resource not accessible by integration' }] }).rerunFailedJobs(77), false);
    assert.equal(await tok({}).rerunFailedJobs(77), false, '404');
    await assert.rejects(tok({ 'POST /repos/acme/web/actions/runs/77/rerun-failed-jobs': [500, 'boom'] }).rerunFailedJobs(77));
  });

  it('check runs carry their details URL', async () => {
    const c = tok({ 'GET /repos/acme/web/commits/abc/check-runs': [200, { check_runs: [{ name: 'test', status: 'completed', conclusion: 'failure', id: 3, details_url: 'https://github.com/acme/web/actions/runs/77/job/1' }] }] });
    assert.equal((await c.checkRuns('abc'))[0].detailsUrl, 'https://github.com/acme/web/actions/runs/77/job/1');
  });

  it('pull info reads who merged and how many commits', async () => {
    const c = tok({ 'GET /repos/acme/web/pulls/7': [200, {
      title: 'Add x', user: { login: 'dev', type: 'User' }, merged_by: { login: 'ann' }, merge_commit_sha: 'm1', merged_at: '2026-12-11T00:00:00Z',
      commits: 3, state: 'closed', head: { sha: 'h1' },
    }] });
    assert.deepEqual(await c.pullInfo(7), { title: 'Add x', author: 'dev', authorIsBot: false, mergedBy: 'ann', mergeSha: 'm1', mergedAt: '2026-12-11T00:00:00Z', commits: 3, state: 'merged', headSha: 'h1' });
    const open = tok({ 'GET /repos/acme/web/pulls/8': [200, { title: 't', user: { login: 'bot[bot]', type: 'Bot' }, merged_by: null, merge_commit_sha: 'test-merge', merged_at: null, commits: 1, state: 'open', head: { sha: 'h' } }] });
    const o = await open.pullInfo(8);
    assert.equal(o.state, 'open');
    assert.equal(o.mergeSha, null, 'an open PR\'s test merge commit is not a merge');
    assert.equal(o.authorIsBot, true);
  });

  it('reads commit parents, the branch tip, the next commit on the branch and the PRs of a commit', async () => {
    const c = tok({
      'GET /repos/acme/web/commits/m1': [200, { sha: 'm1', parents: [{ sha: 'p1' }, { sha: 'f1' }] }],
      'GET /repos/acme/web/branches/main': [200, { commit: { sha: 'tip' } }],
      'GET /repos/acme/web/commits?sha=main&per_page=30': [200, [{ sha: 'tip', parents: [{ sha: 'c2' }] }, { sha: 'c2', parents: [{ sha: 'm1' }] }, { sha: 'm1', parents: [{ sha: 'p1' }] }]],
      'GET /repos/acme/web/commits/m1/pulls': [200, [{ number: 7, merged_at: 't' }, { number: 9, merged_at: null }]],
    });
    assert.deepEqual(await c.commitParents('m1'), ['p1', 'f1']);
    assert.equal(await c.branchTip('main'), 'tip');
    assert.equal(await c.firstParentChild('main', 'm1'), 'c2');
    assert.equal(await c.firstParentChild('main', 'tip'), null);
    assert.deepEqual(await c.prsForCommit('m1'), [7]);
  });

  it('opens and closes a pull request, and review requests skip bots and swallow not-a-collaborator', async () => {
    const calls: Call[] = [];
    const c = tok({
      'POST /repos/acme/web/pulls': [201, { number: 12, html_url: 'https://github.com/acme/web/pull/12' }],
      'POST /repos/acme/web/pulls/12/requested_reviewers': [422, { message: 'Reviews may only be requested from collaborators' }],
      'PATCH /repos/acme/web/pulls/12': [200, {}],
    }, calls);
    assert.deepEqual(await c.openPullRequest({ head: 'factory/revert-7', base: 'main', title: 'Revert "Add x"', body: 'This reverts #7.' }), { number: 12, url: 'https://github.com/acme/web/pull/12' });
    assert.deepEqual(calls[0].body, { head: 'factory/revert-7', base: 'main', title: 'Revert "Add x"', body: 'This reverts #7.' });
    await c.requestReviewers(12, ['ann', 'renovate[bot]']);
    assert.deepEqual(calls[1].body, { reviewers: ['ann'] });
    await c.requestReviewers(12, ['dependabot[bot]']);
    assert.equal(calls.length, 2, 'nobody left to ask: no request');
    await c.closePullRequest(12);
    assert.deepEqual(calls[2].body, { state: 'closed' });
    assert.equal(await c.gitToken(), 'tok');
  });
});

