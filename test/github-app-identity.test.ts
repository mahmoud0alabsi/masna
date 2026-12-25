import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { appManifest, convertCode, newAppUrl, runSetupFlow, saveApp, suggestAppName } from '../src/hosts/app-setup.ts';
import { factoryAppEnv, githubAccess } from '../src/hosts/identity.ts';
import { GitHubHost } from '../src/hosts/github.ts';
import { pipelineDoctor } from '../src/cli-tasks.ts';
import { loadConfig, saveConfig, type FactoryConfig } from '../src/config.ts';
import { project } from './helpers.ts';

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();

/** A fake GitHub that knows one App, installed on acme/web only. */
function fakeGitHub(calls: string[] = []) {
  return (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const auth = String((init?.headers as Record<string, string> | undefined)?.Authorization ?? '');
    calls.push(`${init?.method ?? 'GET'} ${u.replace('https://api.github.com', '')} ${auth.split(' ')[1]?.slice(0, 8) ?? ''}`);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (u.endsWith('/repos/acme/web/installation')) return json(200, { id: 77, permissions: { contents: 'write' } });
    if (u.endsWith('/installation')) return json(404, { message: 'Not Found' });
    if (u.endsWith('/app/installations/77/access_tokens')) return json(201, { token: 'ghs_install', expires_at: new Date(Date.now() + 3600_000).toISOString() });
    if (u.endsWith('/app')) return json(200, { slug: 'my-factory' });
    if (u.includes('/users/my-factory%5Bbot%5D')) return json(200, { id: 4242 });
    if (u.includes('/repos/acme/web/pulls/1')) return json(200, { number: 1 });
    return json(404, {});
  }) as typeof fetch;
}

const appEnv = { MASNA_APP_ID: '123', MASNA_APP_PRIVATE_KEY: PEM };

describe('the factory as its own GitHub identity', () => {
  it('takes the App from masna.yml as env defaults, and lets exported variables win', () => {
    const cfg = { home: '/h', githubApp: { appId: 9, keyFile: 'github-app/x.pem' } };
    assert.deepEqual(factoryAppEnv(cfg, {}), { MASNA_APP_ID: '9', MASNA_APP_PRIVATE_KEY: path.resolve('/h', 'github-app/x.pem') });
    assert.deepEqual(factoryAppEnv(cfg, { MASNA_APP_ID: '1', MASNA_APP_PRIVATE_KEY: 'k' }), {});
    assert.deepEqual(factoryAppEnv({ home: '/h' }, {}), {});
  });

  it('without an App, each kind of token comes from the project\'s env vars, as before', async () => {
    const p = project('web', { repo: 'acme/web', tokenEnv: 'R', writeTokenEnv: 'W', pushTokenEnv: 'P' });
    const a = githubAccess(p, { R: 'r', W: 'w', P: 'p' });
    assert.equal(a.via, 'tokens');
    assert.deepEqual([await a.token('read'), await a.token('write'), await a.token('push')], ['r', 'w', 'p']);
    assert.deepEqual(await a.author(), { name: 'Masna', email: 'masna@localhost' });
  });

  it('with the App, reads, writes and pushes all use its installation token, and commits are the bot\'s', async () => {
    const calls: string[] = [];
    const a = githubAccess(project('web', { repo: 'acme/web', tokenEnv: 'R', pushTokenEnv: 'P' }), { ...appEnv, R: 'personal', P: 'personal' }, fakeGitHub(calls));
    assert.equal(a.via, 'app');
    for (const k of ['read', 'write', 'push'] as const) assert.equal(await a.token(k), 'ghs_install');
    assert.equal(calls.filter((c) => c.includes('access_tokens')).length, 1, 'the installation token is cached');
    assert.deepEqual(await a.author(), { name: 'my-factory[bot]', email: '4242+my-factory[bot]@users.noreply.github.com' });
    const host = new GitHubHost({ apiUrl: 'https://api.github.com', repo: 'acme/web', token: () => a.token('read'), fetchFn: fakeGitHub(calls) });
    await host.getPullRequest(1).catch(() => undefined);
    assert.ok(calls.some((c) => c.startsWith('GET /repos/acme/web/pulls/1 ghs_inst')), calls.join('\n'));
  });

  it('says where to install the App when a repo does not have it', async () => {
    const a = githubAccess(project('api', { repo: 'acme/api' }), appEnv, fakeGitHub());
    await assert.rejects(a.token('read'), /not installed on acme\/api: install it from https:\/\/github\.com\/apps\/my-factory\/installations\/new/);
  });

  it('doctor reports the App instead of a push token, and asks for it when neither is there', async () => {
    const probe = { testCommand: async () => 'npm test', installCommand: async () => 'npm ci', dockerUp: async () => true, imagePresent: async () => true, branchProtected: async () => true, linearStates: async () => [], boardColumns: async () => [] };
    const cfg: FactoryConfig = { home: '/tmp', deployment: 'individual', projects: [project('web', { repo: 'acme/web', pipeline: true })] };
    const env = { ...appEnv, CLAUDE_CODE_OAUTH_TOKEN: 'z', MASNA_USER: 'me@x' };
    const withApp = await pipelineDoctor(cfg, env, { ...probe, access: (p) => githubAccess(p, env, fakeGitHub()) });
    assert.ok(withApp.some((c) => c.ok && /factory's GitHub App/.test(c.line)), withApp.map((c) => c.line).join('\n'));
    const none = await pipelineDoctor(cfg, { CLAUDE_CODE_OAUTH_TOKEN: 'z', MASNA_USER: 'me@x' }, probe);
    assert.ok(none.some((c) => !c.ok && /masna github-app create/.test(c.line)));
  });
});

describe('creating the App', () => {
  it('asks for what the factory needs, installable on any account, and a webhook only with a public URL', () => {
    const m = appManifest({ name: 'f', redirectUrl: 'http://127.0.0.1:1/callback' }) as any;
    assert.equal(m.public, true);
    assert.equal(m.default_permissions.contents, 'write');
    assert.equal(m.default_permissions.pull_requests, 'write');
    assert.equal(m.default_permissions.checks, 'write');
    assert.equal(m.hook_attributes.active, false);
    assert.equal(m.default_events, undefined);
    const pub = appManifest({ name: 'f', redirectUrl: 'x', publicUrl: 'https://f.example/' }) as any;
    assert.equal(pub.hook_attributes.url, 'https://f.example/webhook/github');
    assert.ok(pub.default_events.includes('pull_request'));
    assert.equal(newAppUrl('https://api.github.com', 's'), 'https://github.com/settings/apps/new?state=s');
    assert.equal(newAppUrl('https://ghe.acme.dev/api/v3', 's', 'acme'), 'https://ghe.acme.dev/organizations/acme/settings/apps/new?state=s');
  });

  it('trades the code for the key, keeps the key in a private file and only its path in masna.yml', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    const fetchFn = (async () => new Response(JSON.stringify({ id: 55, slug: 'my-factory', pem: PEM, html_url: 'https://github.com/apps/my-factory', owner: { login: 'mahmoud' } }), { status: 201 })) as typeof fetch;
    await assert.rejects(convertCode('https://api.github.com', '../x', fetchFn), /invalid code/);
    const app = saveApp(home, await convertCode('https://api.github.com', 'abc123', fetchFn));
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(home, app.keyFile!)).mode & 0o777, 0o600); // Windows has no such bits
    saveConfig({ home, deployment: 'individual', projects: [], githubApp: app });
    const text = fs.readFileSync(path.join(home, 'masna.yml'), 'utf8');
    assert.match(text, /app_id: 55/);
    assert.doesNotMatch(text, /BEGIN/);
    assert.deepEqual(loadConfig(home).githubApp, app);
    fs.writeFileSync(path.join(home, 'masna.yml'), 'github_app: { app_id: 1, key_file: "-----BEGIN RSA PRIVATE KEY-----" }\n');
    assert.throws(() => loadConfig(home), /never the key itself/);
  });

  it('runs the browser round trip on 127.0.0.1 and refuses a callback from another setup', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    const fetchFn = (async () => new Response(JSON.stringify({ id: 56, slug: 'my-factory', pem: PEM }), { status: 201 })) as typeof fetch;
    const flow = await runSetupFlow({ apiUrl: 'https://api.github.com', home, name: 'my-factory', fetchFn, timeoutMs: 10_000 });
    const start = await (await fetch(flow.url)).text();
    const state = /state=([a-f0-9]+)/.exec(start)![1];
    assert.match(start, /action="https:\/\/github\.com\/settings\/apps\/new\?state=/);
    assert.match(start, /&#34;redirect_url&#34;:&#34;http:\/\/127\.0\.0\.1:\d+\/callback&#34;/);
    assert.equal((await fetch(`${flow.url}callback?code=abc&state=nope`)).status, 400);
    const done = await fetch(`${flow.url}callback?code=abc&state=${state}`);
    assert.match(await done.text(), /installations\/new/);
    const { app, installUrl } = await flow.done;
    assert.equal(app.appId, 56);
    assert.equal(installUrl, 'https://github.com/apps/my-factory/installations/new');
    assert.ok(fs.existsSync(path.join(home, app.keyFile!)));
  });
});

describe('suggestAppName', () => {
  const answer = (status: number, seen: string[] = []) => (async (url: string | URL | Request) => { seen.push(String(url)); return new Response('{}', { status }); }) as typeof fetch;
  it('offers masna-<login> when GitHub has no App by that name', async () => {
    const seen: string[] = [];
    assert.equal(await suggestAppName({ apiUrl: 'https://api.github.com/', owner: 'AnnSmith', fetchFn: answer(404, seen) }), 'masna-annsmith');
    assert.deepEqual(seen, ['https://api.github.com/apps/masna-annsmith']);
  });
  it('falls back to a random masna-xxxxxx when the name is taken, the check fails, or there is no owner', async () => {
    assert.match(await suggestAppName({ apiUrl: 'https://api.github.com', owner: 'ann', fetchFn: answer(200) }), /^masna-[0-9a-f]{6}$/);
    assert.match(await suggestAppName({ apiUrl: 'https://api.github.com', owner: 'ann', fetchFn: (async () => { throw new Error('offline'); }) as typeof fetch }), /^masna-[0-9a-f]{6}$/);
    assert.match(await suggestAppName({ apiUrl: 'https://api.github.com', owner: null, fetchFn: answer(404) }), /^masna-[0-9a-f]{6}$/);
  });
  it('keeps within GitHub’s 34-character limit', async () => {
    const n = await suggestAppName({ apiUrl: 'https://api.github.com', owner: 'a-very-long-organisation-name-here-x', fetchFn: answer(404) });
    assert.ok(n.length <= 34 && n.startsWith('masna-') && !n.endsWith('-'), n);
  });
});
