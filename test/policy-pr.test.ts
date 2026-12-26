import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { SetupWork } from '../src/api/setup-work.ts';
import type { PolicyFileView } from '../src/api/types.ts';
import { pipelineDoctor } from '../src/cli-tasks.ts';
import type { FactoryConfig, ProjectConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { loadPolicy, runGate } from '../src/gate.ts';
import { Ledger } from '../src/ledger.ts';
import { POLICY_BRANCH } from '../src/names.ts';
import { parsePolicy } from '../src/policy.ts';
import { createServer } from '../src/server.ts';
import { FactoryService } from '../src/service.ts';
import { PolicyPr, prBody, readCommands, withCommands } from '../src/setup/policy-pr.ts';
import { examplePolicyText, FakeHost, file, pr, project } from './helpers.ts';

const PATH = '.masna/policy.yml';
const C = { install: 'npm ci', test: 'npm test' };
const RULES = '# ours\nversion: 1\ndefault_tier: low   # keep\nauto_merge: { low: auto, medium: auto }\n';

/** A GitHub repo in memory, answering the REST calls the pull request needs. */
class FakeGitHub {
  branches = new Map<string, Record<string, string>>([['main', { 'package.json': '{"scripts":{"test":"vitest"}}', 'package-lock.json': '{}' }]]);
  prs: { number: number; state: 'open' | 'closed'; merged_at: string | null; head: string; title: string; body: string; html_url: string }[] = [];
  writes: string[] = [];
  auth = new Set<string>();
  fail: Record<string, [number, string]> = {};
  down = false;

  fetch = (async (input: string, init: RequestInit = {}) => {
    if (this.down) throw new TypeError('fetch failed');
    const u = new URL(input);
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : {};
    this.auth.add((init.headers as Record<string, string>).Authorization);
    const p = decodeURIComponent(u.pathname.replace('/repos/acme/web', ''));
    if (method !== 'GET') this.writes.push(`${method} ${p} ${body.branch ?? body.ref ?? body.head ?? ''}`.trim());
    const failing = this.fail[`${method} ${p.split('/')[1] ?? ''}`];
    if (failing) return Response.json({ message: failing[1] }, { status: failing[0] });
    if (u.pathname === '/app') return Response.json({ slug: 'masna-me' });
    const say = (status: number, v: unknown = {}) => (status === 204 ? new Response(null, { status }) : Response.json(v, { status }));
    const files = (ref: string) => this.branches.get(ref.replace(/^tip-/, ''));
    if (p === '') return say(200, { default_branch: 'main' });
    let m = /^\/branches\/(.+)$/.exec(p);
    if (m) return files(m[1]) ? say(200, { commit: { sha: `tip-${m[1]}` } }) : say(404);
    if (p === '/contents') return say(200, Object.keys(files(u.searchParams.get('ref')!)!).map((name) => ({ name })));
    m = /^\/contents\/(.+)$/.exec(p);
    if (m && method === 'GET') {
      const text = files(u.searchParams.get('ref')!)?.[m[1]];
      return text === undefined ? say(404) : say(200, { type: 'file', encoding: 'base64', content: Buffer.from(text).toString('base64'), sha: `blob:${text.length}` });
    }
    if (m && method === 'PUT') {
      const on = files(body.branch)!;
      if (on[m[1]] !== undefined && body.sha !== `blob:${on[m[1]].length}`) return say(409, { message: 'sha mismatch' });
      on[m[1]] = Buffer.from(body.content, 'base64').toString();
      return say(201);
    }
    if (p === '/git/refs') {
      const name = body.ref.replace('refs/heads/', '');
      if (this.branches.has(name)) return say(422, { message: 'Reference already exists' });
      this.branches.set(name, { ...files(body.sha)! });
      return say(201);
    }
    m = /^\/git\/refs\/heads\/(.+)$/.exec(p);
    if (m && method === 'PATCH') return this.branches.set(m[1], { ...files(body.sha)! }), say(200);
    if (m && method === 'DELETE') return this.branches.delete(m[1]), say(204);
    if (p === '/pulls' && method === 'GET') return say(200, this.prs.filter((x) => `acme:${x.head}` === u.searchParams.get('head')).toReversed());
    if (p === '/pulls') {
      const n = this.prs.length + 7;
      this.prs.push({ number: n, state: 'open', merged_at: null, head: body.head, title: body.title, body: body.body, html_url: `https://github.com/acme/web/pull/${n}` });
      return say(201, this.prs.at(-1));
    }
    return say(404);
  }) as unknown as typeof fetch;

  merge() {
    const x = this.prs.at(-1)!;
    Object.assign(x, { state: 'closed', merged_at: '2026-01-01T00:00:00Z' });
    this.branches.set('main', this.branches.get(x.head)!);
  }
}

const web = (over: Partial<ProjectConfig> = {}) => project('web', { pipeline: true, pushTokenEnv: 'WEB_PUSH', ...over });
const env = { WEB_PUSH: 'secret-push-token' };
const setup = (p = web(), e: Record<string, string> = env) => {
  const gh = new FakeGitHub();
  const it = new PolicyPr({ env: e, fetch: gh.fetch });
  return { gh, p, it, view: async () => (await it.view(p)) as PolicyFileView, open: (install: unknown = C.install, test: unknown = C.test) => it.open(p, install, test) };
};

describe('the policy file with two commands', () => {
  it('is a whole starter for a repo that has none, and the gate accepts it', () => {
    const text = withCommands(null, C);
    assert.deepEqual(parsePolicy(text).pipeline, { installCommand: 'npm ci', testCommand: 'npm test' });
    assert.deepEqual({ ...parsePolicy(text), pipeline: {} }, parsePolicy(examplePolicyText), 'the same rules as the example');
    assert.ok(!text.includes('Commit this'));
    assert.deepEqual(parsePolicy(withCommands('\n', { install: '', test: 'make check' })).pipeline, { testCommand: 'make check' });
  });

  it('quotes whatever a shell line can hold', () => {
    for (const test of ['a: b # c', '"x" \'y\' \\n $HOME `z`', 'yes', '1.0', '- x', '{a: b}', '&a *b !c', '%TAG', 'اختبار 🧪', '| tee log', '\\u0041']) {
      for (const before of [null, RULES]) assert.equal(parsePolicy(withCommands(before, { install: test, test })).pipeline.testCommand, test);
    }
  });

  it('adds only the pipeline block to a file without one, byte for byte', () => {
    for (const before of [RULES, RULES.trimEnd(), RULES.replaceAll('\n', '\r\n'), `\ufeff${RULES}`]) {
      const after = withCommands(before, C);
      assert.ok(after.startsWith(before));
      assert.equal(/[^\r]\n/.test(after), !before.includes('\r\n'));
    }
  });

  it('fills in a pipeline block that lacks a command, and leaves the rest of it', () => {
    const cases: [string, string][] = [
      ['pipeline:\n  install_command: "npm ci"\n  test_command: "" # e.g. npm test\n', 'pipeline:\n  install_command: "npm ci"\n  test_command: "npm test" # e.g. npm test\n'],
      ['pipeline:\n    install_command: npm ci # exact\n\nrequire_checks: true\n', 'pipeline:\n    install_command: npm ci # exact\n    test_command: "npm test"\n\nrequire_checks: true\n'],
      ['pipeline: { install_command: npm i }\n', 'pipeline: { install_command: "npm ci", test_command: "npm test" }\n'],
      ['pipeline: # later\nrequire_checks: true\n', 'pipeline: # later\n  install_command: "npm ci"\n  test_command: "npm test"\nrequire_checks: true\n'],
      ['pipeline:\n  test_command:\n  install_command: npm ci\n', 'pipeline:\n  test_command: "npm test"\n  install_command: npm ci\n'],
    ];
    for (const [before, after] of cases) assert.equal(withCommands(RULES + before, C), RULES + after);
  });

  it('refuses rather than rewrite a file it cannot add to safely', () => {
    for (const bad of [`${RULES}pipeline: npm test\n`, `${RULES}pipeline: {}\n`, `${RULES}a: &x {}\npipeline: *x\n`, '{ version: 1 }\n', `${RULES}...\n`, `${RULES}---\nversion: 1\n`, 'version: 2\n', '- a\n', 'a: [\n', `${RULES}pipeline:\n  install_command: |\n    npm i\n  other: 1\n`]) {
      assert.throws(() => withCommands(bad, C), Error, bad);
    }
  });

  it('takes one line per command and needs the test one', () => {
    assert.deepEqual(readCommands(' npm ci ', ' npm test '), C);
    assert.deepEqual(readCommands(undefined, 'x'), { install: '', test: 'x' });
    for (const [i, t] of [['a', ''], ['a', '  '], ['a', 5], ['a\nb', 'x'], ['a', 'x\ry'], ['a', 'x\u2028y'], ['a', 'x\u0000'], ['a', 'x'.repeat(501)]]) assert.ok('error' in readCommands(i, t), JSON.stringify([i, t]));
  });

  it('keeps commands from being markup in the pull request', () => {
    const body = prBody({ policyPath: PATH }, { install: '', test: 'echo ``` @someone' }, false);
    assert.match(body, /\n````\nTest: {4}echo ``` @someone\n````\n/);
    assert.match(body, /merge it yourself/);
  });
});

describe('opening the policy file\'s pull request', () => {
  it('guesses the commands, opens one pull request on its own branch, waits for its merge, then is ready', async () => {
    const s = setup();
    const form = await s.view();
    assert.deepEqual([form.state, form.exists, form.install, form.test, form.evidence], ['form', false, 'npm ci', 'npm test', ['package.json', 'package-lock.json']]);

    const [a, b] = await Promise.all([s.open(), s.open('other', 'other')]);
    assert.deepEqual([a, b], [{ pr: 7, opened: true }, { pr: 7, opened: false }], 'two tabs, one pull request');
    assert.deepEqual(s.gh.writes, [`POST /git/refs refs/heads/${POLICY_BRANCH}`, `PUT /contents/${PATH} ${POLICY_BRANCH}`, `POST /pulls ${POLICY_BRANCH}`]);
    assert.ok(!(PATH in s.gh.branches.get('main')!), 'nothing on the default branch');
    assert.equal(s.gh.branches.get(POLICY_BRANCH)![PATH], withCommands(null, C));
    assert.ok(!JSON.stringify(s.gh.prs).includes('secret'));
    assert.deepEqual([...s.gh.auth], ['Bearer secret-push-token']);

    const other = (await new PolicyPr({ env, fetch: s.gh.fetch }).view(s.p)) as PolicyFileView;
    assert.deepEqual([other.state, other.pr], ['waiting', { number: 7, url: 'https://github.com/acme/web/pull/7' }], 'a restart sees the same');

    s.gh.merge();
    assert.equal((await s.view()).state, 'ready');
    assert.deepEqual(await s.open(), { pr: null, opened: false });
  });

  it('can be made again after it was closed, from today\'s default branch', async () => {
    const s = setup();
    await s.open('old', 'old');
    s.gh.prs[0].state = 'closed';
    s.gh.branches.get('main')!.new = 'file';
    const v = await s.view();
    assert.deepEqual([v.state, v.pr?.number], ['form', 7]);
    assert.deepEqual(await s.open(), { pr: 8, opened: true });
    assert.equal(s.gh.branches.get(POLICY_BRANCH)!.new, 'file');
    assert.equal((await s.view()).pr?.number, 8);
  });

  it('adds the commands to a file that is there, and keeps an install command it has', async () => {
    const s = setup();
    const before = `${RULES}pipeline:\n  install_command: make deps\n`;
    s.gh.branches.get('main')![PATH] = before;
    const v = await s.view();
    assert.deepEqual([v.state, v.exists, v.install], ['form', true, 'make deps']);
    await s.open('make deps', 'make check');
    assert.equal(s.gh.branches.get(POLICY_BRANCH)![PATH], `${before.trimEnd()}\n  test_command: "make check"\n`);
    assert.match(s.gh.prs[0].body, /Nothing else in the file changes/);
  });

  it('says so, with a link, when the file has to be changed by hand', async () => {
    const s = setup();
    for (const text of [`${RULES}pipeline: npm test\n`, 'version: 1\nrules: [']) {
      s.gh.branches.get('main')![PATH] = text;
      const v = await s.view();
      assert.deepEqual([v.state, v.fileUrl], ['blocked', `https://github.com/acme/web/blob/main/${PATH}`], text);
      assert.match(v.error!, /already has/);
      assert.equal(((await s.open()) as { status: number }).status, 409);
    }
    assert.deepEqual(s.gh.writes, []);
  });

  it('says what is missing when Masna cannot open one', async () => {
    const none = setup(web(), {});
    assert.match((await none.view()).error!, /Connect its GitHub App/);
    assert.equal(((await none.open()) as { status: number }).status, 409);
    const local = setup(web({ localPolicy: '/tmp/p.yml' }));
    assert.match((await local.view()).error!, /file on this computer/);
    assert.deepEqual([...none.gh.auth, ...local.gh.auth], []);

    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const app = setup(web(), { MASNA_APP_ID: '1', MASNA_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString() });
    assert.match((await app.view()).error!, /not installed on acme\/web/);

    const empty = setup();
    empty.gh.fail['GET branches'] = [404, 'Branch not found'];
    assert.match((await empty.view()).error!, /no commits yet/);
  });

  it('cleans its branch up when GitHub refuses, and lets the page keep what it shows', async () => {
    const s = setup();
    s.gh.fail['POST pulls'] = [403, 'Resource not accessible by integration'];
    const r = (await s.open()) as { status: number; error: string };
    assert.equal(r.status, 502);
    assert.match(r.error, /can write to its contents and pull requests/);
    assert.ok(!s.gh.branches.has(POLICY_BRANCH));
    s.gh.down = true;
    assert.match(((await s.it.view(s.p)) as unknown as { error: string }).error, /Could not reach GitHub/);
    assert.ok(!('state' in (await s.it.view(s.p))));
    s.gh.down = false;
    s.gh.fail = {};
    assert.deepEqual(await s.open(), { pr: 7, opened: true }, 'a failure does not block the next try');
  });
});

describe('the policy file\'s pull request in Masna', () => {
  it('always needs a person, wherever the project keeps its policy', async () => {
    const host = new FakeHost();
    const loose = 'version: 1\ndefault_tier: low\nrequire_checks: false\nauto_merge: { low: auto, medium: auto }\n';
    for (const [i, policyPath] of [PATH, 'config/masna.yml'].entries()) {
      const p = web({ policyPath });
      host.files.set(`main:${policyPath}`, loose);
      host.prs.set(i, pr([file(policyPath)], { number: i }));
      host.prs.set(i + 10, pr([file('moved.yml', 0, 0, policyPath)], { number: i + 10 }));
      for (const n of [i, i + 10]) {
        const d = await runGate({ project: p, host, prNumber: n, loaded: await loadPolicy(p, host) });
        assert.deepEqual([d.verdict, d.finalTier], ['needs_human', 'high'], policyPath);
      }
      host.prs.set(20, pr([file('src/a.ts')], { number: 20 }));
      assert.equal((await runGate({ project: p, host, prNumber: 20, loaded: await loadPolicy(p, host) })).verdict, 'would_auto_merge');
    }
  });

  it('is judged but never becomes a task; any other change on that branch does', async () => {
    const host = new FakeHost();
    host.files.set(`main:${PATH}`, RULES);
    host.prs.set(7, pr([file(PATH)], { number: 7, headRef: POLICY_BRANCH }));
    host.prs.set(8, pr([file(PATH), file('src/a.ts')], { number: 8, headRef: POLICY_BRANCH }));
    const asked: number[] = [];
    const note = async (_p: unknown, x: { number: number }) => void asked.push(x.number);
    const p = web();
    const service = new FactoryService({ home: os.tmpdir(), deployment: 'individual', projects: [p] }, await Ledger.open(new SqliteDb(':memory:')), {
      hostFor: () => host, log: () => {}, tasks: { pipeline: { reviewOwnPr: note, onCi: note }, store: { list: async () => [] } } as any,
    });
    assert.equal((await service.judge(p, 7))!.verdict, 'needs_human');
    await service.judge(p, 8);
    assert.deepEqual(asked, [8, 8]);
  });

  it('a missing file is the check the form is for, one that cannot be read is not', async () => {
    const cfg: FactoryConfig = { home: '/tmp', deployment: 'individual', projects: [web()] };
    const host = new FakeHost();
    const probe = { dockerUp: async () => false, imagePresent: async () => true, branchProtected: async () => true, linearStates: async () => [], boardColumns: async () => [], installCommand: async () => null, testCommand: async (p: ProjectConfig) => (await loadPolicy(p, host)).policy.pipeline.testCommand ?? null };
    const failing = async () => (await pipelineDoctor(cfg, env, probe, 'me@x')).filter((c) => !c.ok && c.id!.startsWith('policy')).map((c) => c.id);
    assert.deepEqual(await failing(), ['policy-test-command']);
    host.files.set(`main:${PATH}`, 'version: 2');
    assert.deepEqual(await failing(), ['policy']);
  });

  it('over HTTP: needs the CSRF token and a solo Masna, and tells the ledger once', async () => {
    for (const deployment of ['individual', 'team'] as const) {
      const gh = new FakeGitHub();
      const ledger = await Ledger.open(new SqliteDb(':memory:'));
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
      const service = new FactoryService({ home, deployment, projects: [web()] }, ledger, { hostFor: () => new FakeHost(), log: () => {}, tasks: null });
      const server = createServer({ service, dbKind: 'sqlite', setupWork: new SetupWork(service, { env: { ...env }, fetch: gh.fetch }) } as any);
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      try {
        const { csrf } = (await (await fetch(`${base}/api/session`)).json()) as { csrf: string };
        const post = async (body: object, token = csrf, origin = base) => {
          const r = await fetch(`${base}/api/setup/policy`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': token, origin }, body: JSON.stringify(body) });
          return { status: r.status, text: await r.text() };
        };
        const body = { project: 'web', ...C };
        assert.equal((await post(body, 'no')).status, 403);
        assert.equal((await post(body, csrf, 'http://evil.test')).status, 403);
        const look = await fetch(`${base}/api/setup/policy?project=web`);
        if (deployment === 'team') {
          assert.equal(look.status, 403);
          assert.match((await post(body)).text, /team deployment/);
          assert.deepEqual([...gh.auth], []);
          continue;
        }
        assert.equal(((await look.json()) as PolicyFileView).state, 'form');
        assert.equal((await fetch(`${base}/api/setup/policy?project=nope`)).status, 404);
        assert.equal((await post({ ...body, project: '__proto__' })).status, 404);
        assert.equal((await post({ ...body, test: '' })).status, 400);
        assert.deepEqual(gh.writes, []);
        const r = await post(body);
        assert.equal(r.status, 200, r.text);
        assert.equal((await post(body)).status, 200);
        const events = (await ledger.events({ limit: 20 })).filter((e) => e.type === 'config.policy_pr_opened');
        assert.equal(events.length, 1);
        assert.ok(!(r.text + JSON.stringify(events)).includes('secret'));
      } finally {
        server.close();
      }
    }
  });
});
