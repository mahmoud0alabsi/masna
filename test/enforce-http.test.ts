import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type { FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { createServer } from '../src/server.ts';
import { FactoryService } from '../src/service.ts';
import { FakeEnforceClient } from './fakes.ts';
import { examplePolicyText, FakeHost, file, pr, project } from './helpers.ts';

/** 30 low-tier PRs the gate would have merged, all merged by people with no objection: low graduates. */
async function graduateLow(ledger: Ledger, id: string) {
  for (let n = 1; n <= 30; n++) {
    await ledger.recordDecision({ project: id, prNumber: n, headSha: `s${n}`, baseSha: 'b', policyHash: 'h', policySource: 's', mode: 'enforce', deterministicTier: 'low', finalTier: 'low', verdict: 'would_auto_merge', reasons: [], tripwires: [], facts: pr([file('docs/a.md')], { number: n, headSha: `s${n}` }) });
    await ledger.recordOutcome({ project: id, prNumber: n, state: 'merged', mergedAt: '2026-12-10T00:00:00Z', approvals: 1, changesRequested: 0, reverted: false });
  }
}

describe('dashboard: enforcement', () => {
  const servers: Server[] = [];
  let base = '';
  let teamBase = '';
  let service: FactoryService;
  let client: FakeEnforceClient;

  before(async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    await graduateLow(ledger, 'web');
    const host = new FakeHost();
    host.files.set('main:.factory/policy.yml', examplePolicyText);
    client = new FakeEnforceClient();
    const cfg: FactoryConfig = { home: '/tmp', deployment: 'individual', projects: [project('web', { mode: 'enforce', enforce: { ciChecks: ['test'] } }), project('docs', { mode: 'enforce', enforce: { ciChecks: ['test'] } })] };
    service = new FactoryService(cfg, ledger, { hostFor: () => host, enforceClientFor: () => client, log: () => {}, tasks: null });
    const team = new FactoryService({ ...cfg, deployment: 'team' }, ledger, { hostFor: () => host, enforceClientFor: () => client, log: () => {}, tasks: null });
    const listen = async (s: Server) => {
      await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
      servers.push(s);
      return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    };
    base = await listen(createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service, dbKind: 'sqlite', actor: 'me@example.com' }));
    teamBase = await listen(createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service: team, dbKind: 'sqlite' }));
  });
  after(() => servers.forEach((s) => s.close()));

  const page = async (url: string) => (await fetch(url)).text();
  const csrfOf = async (url: string) => /name="csrf" value="([^"]+)"/.exec(await page(url))![1];
  const post = (url: string, origin: string, form: Record<string, string>) =>
    fetch(url, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin }, body: new URLSearchParams(form).toString() });
  const st = () => service.enforce!.state;

  it('the PR page shows what happened after the merge, and the project lists recent reverts', async () => {
    await service.reverts!.store.start({ project: 'web', pr: 3, title: 'PR 3', mergeSha: 'm'.repeat(40), beforeSha: 'b'.repeat(40), mergedAt: new Date().toISOString(), auto: true });
    await service.reverts!.store.update('web', 3, { status: 'revert_open', check: '<i>test</i>', revertPr: 40, autoMerge: true });
    const html = await page(`${base}/projects/web/prs/3`);
    assert.match(html, /After the merge/);
    assert.match(html, /&lt;i&gt;test&lt;\/i&gt;/);
    assert.match(html, /pull\/40/);
    const proj = await page(`${base}/projects/web`);
    assert.match(proj, /Recent reverts/);
    assert.match(proj, /\/projects\/web\/prs\/3/);
  });

  it('project page shows style, identity, kill state and each tier with its control', async () => {
    const html = await page(`${base}/projects/web`);
    assert.match(html, /<h2 id="enf-h">Enforcement<\/h2>/);
    assert.match(html, /Gate style/);
    assert.match(html, /GitHub App/);
    assert.match(html, /Auto-merging is on/);
    assert.match(html, /name="tier" value="low"/);
    assert.match(html, /High risk always needs a person/);
  });

  it('switching a graduated tier on from the dashboard', async () => {
    const csrf = await csrfOf(`${base}/projects/web`);
    const res = await post(`${base}/projects/web/enforce`, base, { csrf, tier: 'low', on: '1' });
    assert.equal(res.status, 303);
    assert.ok((await st().tiersOn('web')).has('low'));
    assert.match(await page(`${base}/projects/web`), /Low risk merges without a person/);
    const off = await post(`${base}/projects/web/enforce`, base, { csrf, tier: 'low', on: '0' });
    assert.equal(off.status, 303);
    assert.equal((await st().tiersOn('web')).size, 0);
  });

  it('an ungraduated tier shows why and has no plain on button', async () => {
    const html = await page(`${base}/projects/docs`);
    const low = /<li class="tier-row" data-tier="low">[\s\S]*?<\/li>/.exec(html)![0];
    assert.match(low, /needs ≥30 settled PRs/);
    assert.doesNotMatch(low, />Let it auto-merge</);
    assert.match(low, /Switch on before it graduates/);
    const csrf = await csrfOf(`${base}/projects/docs`);
    const res = await post(`${base}/projects/docs/enforce`, base, { csrf, tier: 'low', on: '1' });
    assert.equal(res.status, 409);
    assert.match(await res.text(), /has not graduated yet/);
    assert.equal((await post(`${base}/projects/docs/enforce`, base, { csrf, tier: 'low', on: '1', force: '1' })).status, 303);
    assert.equal((await st().tiersOn('docs')).has('low'), true);
    await st().setTier('docs', 'low', false, 'me');
  });

  it('a tier the repo policy keeps human says so and has no controls', async () => {
    const html = await page(`${base}/projects/web`);
    const medium = /<li class="tier-row" data-tier="medium">[\s\S]*?<\/li>/.exec(html)![0];
    assert.match(medium, /auto_merge\.medium: human/);
    assert.doesNotMatch(medium, /<form/);
  });

  it('Stop auto-merging flips the project kill switch, and the global one from the overview', async () => {
    let csrf = await csrfOf(`${base}/projects/web`);
    assert.equal((await post(`${base}/kill`, base, { csrf, project: 'web', on: '1' })).status, 303);
    assert.equal((await st().killed('web')).on, true);
    assert.equal((await st().killed('docs')).on, false);
    assert.match(await page(`${base}/projects/web`), /Auto-merging is stopped for web/);
    assert.equal((await post(`${base}/kill`, base, { csrf, project: 'web', on: '0' })).status, 303);
    csrf = await csrfOf(`${base}/`);
    assert.equal((await post(`${base}/kill`, base, { csrf, project: '*', on: '1' })).status, 303);
    assert.equal((await st().killed('docs')).scope, 'global');
    assert.match(await page(`${base}/`), /Auto-merging is stopped for every project/);
    await post(`${base}/kill`, base, { csrf, project: '*', on: '0' });
  });

  it('overview banner for kill switch, drop-back and rules mismatch', async () => {
    await st().setTier('web', 'low', true, 'me', { graduates: true });
    await st().dropBack('web', 'low', 'PR #3 was reverted', 3);
    client.rules.requiredReviews = 1;
    service.enforce!.enforcer.forget('web');
    service.enforce!.enforcer.forget('docs');
    const html = await page(`${base}/`);
    assert.match(html, /class="enf-banner /);
    assert.match(html, /low tier of <a[^>]*>web<\/a> needs a person again: PR #3 was reverted/);
    assert.match(html, /Branch rules for <a[^>]*>web<\/a> do not match/);
    client.rules.requiredReviews = 0;
  });

  it('POST without CSRF is refused', async () => {
    assert.equal((await post(`${base}/kill`, base, { project: '*', on: '1' })).status, 403);
    assert.equal((await st().killed('web')).on, false);
  });

  it('a team dashboard without a password can stop auto-merging but not start it', async () => {
    const csrf = await csrfOf(`${teamBase}/projects/web`);
    assert.equal((await post(`${teamBase}/projects/web/enforce`, teamBase, { csrf, tier: 'low', on: '1' })).status, 403);
    assert.equal((await post(`${teamBase}/kill`, teamBase, { csrf, project: '*', on: '1' })).status, 303);
    assert.equal((await post(`${teamBase}/kill`, teamBase, { csrf, project: '*', on: '0' })).status, 403);
    await st().setKill('*', false, 'test');
  });
});
