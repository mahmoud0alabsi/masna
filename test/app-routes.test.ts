import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { loadConfig, type FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { ManifestFlow } from '../src/hosts/app-setup.ts';
import { Ledger } from '../src/ledger.ts';
import { createServer } from '../src/server.ts';
import { FactoryService } from '../src/service.ts';
import { FakeHost, project } from './helpers.ts';

const PEM = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();

async function serve(deployment: 'individual' | 'team') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const cfg: FactoryConfig = { home, deployment, projects: [project('web')] };
  const service = new FactoryService(cfg, ledger, { hostFor: () => new FakeHost(), log: () => {}, tasks: null });
  const fetchFn = (async () => new Response(JSON.stringify({ id: 77, slug: 'my-factory', pem: PEM }), { status: 201 })) as typeof fetch;
  const flow = new ManifestFlow({ apiUrl: 'https://api.github.com', home, fetchFn });
  const server = createServer({ service, dbKind: 'sqlite', appFlow: flow } as any);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, home, service, ledger, close: () => server.close() };
}

describe('creating the GitHub App from the dashboard', () => {
  it('hands GitHub the manifest, then saves the App GitHub sends back, once', async () => {
    const saved = { id: process.env.FACTORY_APP_ID, key: process.env.FACTORY_APP_PRIVATE_KEY };
    delete process.env.FACTORY_APP_ID;
    delete process.env.FACTORY_APP_PRIVATE_KEY;
    const s = await serve('individual');
    try {
      const start = await fetch(`${s.base}/github-app/new?org=acme`);
      const html = await start.text();
      assert.equal(start.status, 200);
      assert.match(html, /action="https:\/\/github\.com\/organizations\/acme\/settings\/apps\/new\?state=/);
      assert.match(start.headers.get('content-security-policy')!, /script-src 'sha256-.*form-action https:\/\/github\.com;/);
      assert.match(html, /redirect_url&#34;:&#34;http:\/\/127\.0\.0\.1:\d+\/github-app\/callback/);
      assert.equal((await fetch(`${s.base}/github-app/new?org=${encodeURIComponent('a/b')}`)).status, 400);
      const state = /state=([a-f0-9]+)/.exec(html)![1];

      assert.equal((await fetch(`${s.base}/github-app/callback?code=abc&state=forged`)).status, 400);
      const done = await fetch(`${s.base}/github-app/callback?code=abc&state=${state}`);
      assert.equal(done.status, 200);
      assert.match(await done.text(), /apps\/my-factory\/installations\/new/);
      assert.equal(loadConfig(s.home).githubApp?.appId, 77);
      assert.equal(process.env.FACTORY_APP_ID, '77', 'the running factory uses the App right away');
      assert.ok((await s.ledger.events({ project: 'web', limit: 5 })).some((e) => e.type === 'github_app.created'));
      assert.equal((await fetch(`${s.base}/github-app/callback?code=abc&state=${state}`)).status, 400, 'a state works once');
      assert.match(await (await fetch(`${s.base}/github-app/new`)).text(), /already has a GitHub App/);
    } finally {
      s.close();
      for (const [k, v] of [['FACTORY_APP_ID', saved.id], ['FACTORY_APP_PRIVATE_KEY', saved.key]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('is not offered on a team factory', async () => {
    const s = await serve('team');
    try {
      assert.equal((await fetch(`${s.base}/github-app/new`)).status, 403);
    } finally {
      s.close();
    }
  });
});
