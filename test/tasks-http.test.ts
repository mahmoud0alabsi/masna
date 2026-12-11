import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type { FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { parsePolicy } from '../src/policy.ts';
import { ProofStore } from '../src/proof/store.ts';
import { createServer } from '../src/server.ts';
import { FactoryService } from '../src/service.ts';
import { Pipeline } from '../src/tasks/pipeline.ts';
import { TaskStore } from '../src/tasks/store.ts';
import type { TaskSystem } from '../src/tasks/wiring.ts';
import { project } from './helpers.ts';

function taskSystem(ledger: Ledger, cfg: FactoryConfig): TaskSystem {
  const store = new TaskStore(ledger);
  const policy = parsePolicy('version: 1\n');
  const pipeline = new Pipeline({
    store, cfg,
    runnerFor: () => { throw new Error('no agents in HTTP tests'); },
    sandbox: { available: async () => false, run: async () => ({ code: 1, stdout: '', stderr: '', timedOut: false }) },
    workspace: { clone: async () => {}, reset: async () => {}, diff: async () => ({ files: [], patch: '' }), commitAll: async () => '', push: async () => {}, fetchBranch: async () => null, isAncestor: async () => true, resetTo: async () => {},
      head: async () => '', treeHash: async () => '', treeOf: async () => '', changedSince: async () => [], publish: async () => {} },
    writerFor: () => ({ createPullRequest: async () => ({ number: 1, url: '' }), updatePullRequest: async () => {}, branchProtected: async () => true }),
    linearFor: () => null,
    loadPolicy: async () => ({ policy, defaultBranch: 'main' }),
    enqueue: async () => {},
    log: () => {},
  });
  return { store, pipeline, linearFor: () => null };
}

async function inReview(store: TaskStore, title: string) {
  const t = await store.create({ project: 'web', source: 'dashboard', title, body: 'body' });
  await store.transition(t.id, ['new'], 'planning', {}, { type: 't' });
  return (await store.transition(t.id, ['planning'], 'plan_review', { plan: '### Plan\nDo <it>', planHash: `h-${title.length}`, planFiles: ['a.ts'] }, { type: 't' }))!;
}

describe('dashboard: tasks', () => {
  const servers: Server[] = [];
  let base = '';
  let teamBase = '';
  let sys: TaskSystem;
  let ledger: Ledger;
  let home = '';

  before(async () => {
    ledger = await Ledger.open(new SqliteDb(':memory:'));
    const p = project('web', { pipeline: true, pushTokenEnv: 'P' });
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-http-'));
    const cfg: FactoryConfig = { home, deployment: 'individual', projects: [p] };
    sys = taskSystem(ledger, cfg);
    const service = new FactoryService(cfg, ledger, { log: () => {}, tasks: sys });
    const teamCfg: FactoryConfig = { ...cfg, deployment: 'team' };
    const teamService = new FactoryService(teamCfg, ledger, { log: () => {}, tasks: taskSystem(ledger, teamCfg) });
    const listen = async (s: Server) => {
      await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
      servers.push(s);
      return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    };
    base = await listen(createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service, dbKind: 'sqlite', actor: 'me@example.com' }));
    teamBase = await listen(createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service: teamService, dbKind: 'sqlite', dashboardPassword: 'pw', actor: 'me@example.com' }));
  });
  after(() => servers.forEach((s) => s.close()));

  const csrfOf = async (url: string, cookie = '') => {
    const html = await (await fetch(url, { headers: { Cookie: cookie } })).text();
    return /name="csrf" value="([^"]+)"/.exec(html)![1];
  };
  const planHashOf = async (url: string) => /name="plan_hash" value="([^"]+)"/.exec(await (await fetch(url)).text())?.[1];
  const post = (url: string, origin: string, body: Record<string, string>, cookie = '') =>
    fetch(url, {
      method: 'POST', redirect: 'manual',
      headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
      body: new URLSearchParams(body).toString(),
    });

  it('creates a task from the form, with CSRF', async () => {
    assert.equal((await post(`${base}/tasks`, base, { project: 'web', title: 'x', body: '' })).status, 403);
    const csrf = await csrfOf(`${base}/tasks/new?project=web`);
    const res = await post(`${base}/tasks`, base, { csrf, project: 'web', title: 'Export as CSV', body: 'From the dashboard' });
    assert.equal(res.status, 303);
    const id = Number(/\/tasks\/(\d+)$/.exec(res.headers.get('location')!)![1]);
    const t = await sys.store.get(id);
    assert.deepEqual([t!.title, t!.source], ['Export as CSV', 'dashboard']);
    assert.ok(['new', 'planning', 'stuck'].includes(t!.state), t!.state); // the queue may already have picked it up
  });

  it('refuses a task without a title', async () => {
    const csrf = await csrfOf(`${base}/tasks/new?project=web`);
    assert.equal((await post(`${base}/tasks`, base, { csrf, project: 'web', title: '  ', body: '' })).status, 400);
  });

  it('lists and shows tasks with everything escaped', async () => {
    const t = await inReview(sys.store, '<script>alert(1)</script>');
    const list = await (await fetch(`${base}/tasks`)).text();
    assert.ok(!list.includes('<script>alert'));
    assert.match(list, /Waiting for approval/);
    const page = await (await fetch(`${base}/tasks/${t.id}`)).text();
    assert.ok(!page.includes('<script>alert'));
    assert.match(page, /Do &lt;it&gt;/);
    assert.match(page, /Approve plan/);
  });

  it('approves a plan from the dashboard as the local user', async () => {
    const t = await inReview(sys.store, 'approve me');
    const csrf = await csrfOf(`${base}/tasks/${t.id}`);
    const planHash = await planHashOf(`${base}/tasks/${t.id}`);
    assert.ok(planHash, 'the approve form carries the plan hash');
    const res = await post(`${base}/tasks/${t.id}/approve`, base, { csrf, plan_hash: planHash! });
    assert.equal(res.status, 303);
    const after = await sys.store.get(t.id);
    assert.deepEqual([after!.state, after!.approvedBy, after!.approvedVia], ['approved', 'me@example.com', 'dashboard']);
  });

  it('refuses an approval for a plan that changed after the page was opened', async () => {
    const t = await inReview(sys.store, 'stale');
    const csrf = await csrfOf(`${base}/tasks/${t.id}`);
    const res = await post(`${base}/tasks/${t.id}/approve`, base, { csrf, plan_hash: 'the-plan-i-saw-earlier' });
    assert.equal(res.status, 403);
    assert.match(await res.text(), /plan changed/);
    assert.equal((await sys.store.get(t.id))!.state, 'plan_review');
  });

  it('does not approve from the team dashboard, which cannot tell who you are yet', async () => {
    const t = await inReview(sys.store, 'team');
    const login = await post(`${teamBase}/login`, teamBase, { password: 'pw' });
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const csrf = await csrfOf(`${teamBase}/tasks/${t.id}`, cookie);
    const res = await post(`${teamBase}/tasks/${t.id}/approve`, teamBase, { csrf }, cookie);
    assert.equal(res.status, 403);
    assert.equal((await sys.store.get(t.id))!.state, 'plan_review');
  });

  it('shows the proof of work on the task page and serves its images', async () => {
    const t = await sys.store.create({ project: 'web', source: 'dashboard', title: 'With proof', body: '' });
    await new ProofStore(ledger.db).save({
      taskId: t.id, commit: 'abc1234def', hasSteps: true, deviations: [], createdAt: '2026-12-11T10:00:00Z',
      receipt: { command: 'npm test', ok: true, exitCode: 0, seconds: 12, counts: { passed: 142, failed: 0, skipped: 0 }, changedTests: { files: [], names: [] }, tail: 'ok', testedTree: 't', changedByTests: [] },
      checklist: [{ step: 1, text: 'Add <b>bold</b> export', status: 'done', where: [], tests: [] }],
      screenshots: { shots: [{ page: '/', width: 390, side: 'after', path: `${t.id}/abc1234/home-390-after.png` }] },
    });
    fs.mkdirSync(path.join(home, 'proof', String(t.id)), { recursive: true });
    fs.writeFileSync(path.join(home, 'proof', String(t.id), 'home-390-after.png'), 'PNGDATA');
    const html = await (await fetch(`${base}/tasks/${t.id}`)).text();
    assert.match(html, /Proof of work/);
    assert.match(html, /142 passed, 0 failed/);
    assert.match(html, /Add &lt;b&gt;bold&lt;\/b&gt; export/);
    assert.match(html, new RegExp(`<img src="/tasks/${t.id}/proof/home-390-after\\.png"`));
    const img = await fetch(`${base}/tasks/${t.id}/proof/home-390-after.png`);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.equal(await img.text(), 'PNGDATA');
    for (const bad of ['..%2F..%2Fx.png', 'a.PNG.svg', 'missing.png']) assert.equal((await fetch(`${base}/tasks/${t.id}/proof/${bad}`)).status, 404, bad);
  });
});

describe('dashboard: a policy that cannot be read', () => {
  it('shows why and hides the approve button', async () => {
    const { taskPage } = await import('../src/dashboard-tasks.ts');
    const task = { id: 9, project: 'web', title: 't', body: '', state: 'plan_review', plan: 'p', planFiles: ['a'], findings: [], fixRounds: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } as any;
    const ctx = { cfg: { home: '/tmp', deployment: 'individual', projects: [] }, dbKind: 'sqlite', csrf: 'x', authed: false, passwordSet: false } as any;
    const html = taskPage(ctx, { task, project: undefined, runs: [], events: [], need: { error: 'GitHub 404 for /repos/a/b: {"message":"Not Found"}' }, canApproveHere: true, approveNote: '' });
    assert.match(html, /Could not read the policy, so nobody can approve yet: GitHub 404 for \/repos\/a\/b/);
    assert.ok(!html.includes('Not Found'));
    assert.ok(!html.includes('Approve plan'));
  });

});
