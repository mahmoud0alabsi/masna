import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Actions } from '../src/api/actions.ts';
import { credentialRows, FactorySettings, factoryView } from '../src/api/factory-settings.ts';
import { loadConfig, type FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { FactoryService } from '../src/service.ts';
import { FakeHost, project } from './helpers.ts';

const PEM = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();

/** GitHub with App 55 ("Mahmoud's bot", slug mahmouds-bot), installed on acme/web only. */
const github = (slug = 'mahmouds-bot') =>
  (async (url: string | URL) => {
    const u = String(url);
    const j = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (u.endsWith('/app')) return j(200, { slug, name: "Mahmoud's bot", owner: { login: 'acme', type: 'Organization' }, html_url: `https://github.com/apps/${slug}` });
    if (u.endsWith('/repos/acme/web/installation')) return j(200, { id: 9 });
    if (u.endsWith('/installation')) return j(404, {});
    if (u.endsWith('/access_tokens')) return j(201, { token: 'ghs_x', expires_at: new Date(Date.now() + 3600_000).toISOString() });
    return j(404, {});
  }) as typeof fetch;

async function setup(deployment: 'individual' | 'team' = 'individual') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const cfg: FactoryConfig = { home, deployment, projects: [project('web', { repo: 'acme/web' }), project('api', { repo: 'acme/api', pipeline: true, linear: { team: 'ENG', label: 'factory', apiKeyEnv: 'LINEAR_API_KEY', states: {} as any } })] };
  const service = new FactoryService(cfg, ledger, { hostFor: () => new FakeHost(), log: () => {}, tasks: null });
  const keyFile = path.join(home, 'downloaded.pem');
  fs.writeFileSync(keyFile, PEM, { mode: 0o644 });
  return { home, service, ledger, keyFile };
}

describe('factory settings', () => {
  it('lists the credentials it reads by name, and which the App makes unnecessary', () => {
    const projects = [project('web', { tokenEnv: 'WEB_TOKEN', pipeline: true, pushTokenEnv: 'WEB_PUSH' })];
    const withTokens = credentialRows(projects, false, { WEB_TOKEN: 'secret' });
    const row = (rows: typeof withTokens, n: string) => rows.find((r) => r.name === n)!;
    assert.equal(row(withTokens, 'WEB_TOKEN').set, true);
    assert.equal(row(withTokens, 'WEB_TOKEN').needed, true);
    assert.equal(row(withTokens, 'CLAUDE_CODE_OAUTH_TOKEN').needed, true);
    assert.ok(!JSON.stringify(withTokens).includes('secret'), 'values never appear');
    const withApp = credentialRows(projects, true, {});
    assert.equal(row(withApp, 'WEB_TOKEN').needed, false);
    assert.equal(row(withApp, 'WEB_PUSH').needed, false);
    assert.match(row(withApp, 'CLAUDE_CODE_OAUTH_TOKEN').howTo!, /claude setup-token/);
    const linear = credentialRows([project('api', { linear: { team: 'ENG', label: 'factory', apiKeyEnv: 'LINEAR_API_KEY', states: {} as any } })], true, {});
    assert.match(row(linear, 'LINEAR_API_KEY').howTo!, /Read and Write only.*Team access: only ENG/s, 'the least access Linear needs, for its team only');
  });

  it('offers the Linear key before any project uses Linear, without calling it missing', () => {
    const offered = (env: Record<string, string>) => credentialRows([project('web', {})], true, env).find((r) => r.name === 'LINEAR_API_KEY')!;
    assert.deepEqual([offered({}).set, offered({}).needed, offered({}).offer, offered({}).canSave], [false, false, true, true]);
    assert.equal(offered({ LINEAR_API_KEY: 'x' }).set, true);
    assert.match(offered({}).howTo!, /Team access: only the teams you will use/);
    const own = project('api', { linear: { team: 'ENG', label: 'factory', apiKeyEnv: 'ACME_LINEAR_KEY', states: {} as any } });
    assert.equal(credentialRows([own], true, { ACME_LINEAR_KEY: 'x' }).find((r) => r.name === 'LINEAR_API_KEY'), undefined, 'Linear already has its key');
  });

  it('connects an existing App after GitHub accepts its key, shows it, follows a rename, and disconnects', async () => {
    const { home, service, keyFile } = await setup();
    const env: Record<string, string | undefined> = {};
    const s = new FactorySettings(service, { env, fetchFn: github() });
    const badId = await s.useExistingApp('abc', keyFile);
    assert.ok('error' in badId && /App ID/.test(badId.error));
    const inline = await s.useExistingApp('55', PEM);
    assert.ok('error' in inline && /path of the key file/.test(inline.error));
    const r = await s.useExistingApp('55', keyFile);
    assert.ok('app' in r, JSON.stringify(r));
    if (process.platform !== 'win32') assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600, 'the key is made private'); // Windows has no such bits
    assert.deepEqual(loadConfig(home).githubApp, { appId: 55, slug: 'mahmouds-bot', keyFile: 'downloaded.pem', owner: 'acme', orgOwned: true, htmlUrl: 'https://github.com/apps/mahmouds-bot' });
    assert.equal(env.MASNA_APP_ID, '55');

    const view = await factoryView(service, { actor: 'me@x', pollSeconds: 60, webhooks: false, password: false, env, fetchFn: github() });
    assert.equal(view.github.app?.slug, 'mahmouds-bot');
    assert.equal(view.github.app?.settingsUrl, 'https://github.com/organizations/acme/settings/apps/mahmouds-bot');
    assert.deepEqual(view.github.projects.map((p) => [p.id, p.installed]), [['web', true], ['api', false]]);

    // Renamed on GitHub: the view picks the new name up and masna.yml follows.
    const renamed = await factoryView(service, { actor: null, pollSeconds: 0, webhooks: false, password: false, env, fetchFn: github('factory-bot') });
    assert.equal(renamed.github.app?.slug, 'factory-bot');
    assert.equal(loadConfig(home).githubApp?.slug, 'factory-bot');

    assert.deepEqual(s.disconnect(), { ok: true });
    assert.equal(env.MASNA_APP_ID, undefined);
    assert.equal(loadConfig(home).githubApp, undefined);
  });

  it('leaves an App from the environment alone', async () => {
    const { service, keyFile } = await setup();
    const env = { MASNA_APP_ID: '1', MASNA_APP_PRIVATE_KEY: keyFile };
    const s = new FactorySettings(service, { env, fetchFn: github() });
    assert.ok('error' in s.disconnect());
    assert.ok('error' in (await s.useExistingApp('55', keyFile)));
  });

  it('adds a project in observe mode, from the dashboard of an individual factory only', async () => {
    const { home, service } = await setup();
    const actions = new Actions({ service, actor: 'me@x', passwordSet: false });
    const r = await actions.addProject('docs', 'https://github.com/acme/docs.git');
    assert.equal(r.ok, true, r.error);
    const added = loadConfig(home).projects.find((p) => p.id === 'docs')!;
    assert.equal(added.repo, 'acme/docs');
    assert.equal(added.mode, 'observe');
    assert.equal((await actions.addProject('docs', 'acme/docs')).status, 400);
    assert.match((await actions.addProject('Bad Name', 'acme/x')).error!, /invalid project id/);

    const team = await setup('team');
    const teamActions = new Actions({ service: team.service, actor: null, passwordSet: true });
    assert.equal((await teamActions.addProject('docs', 'acme/docs')).status, 403);
    assert.equal((await teamActions.disconnectApp()).status, 403);
  });
});
