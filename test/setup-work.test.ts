import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net, { type AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { wantedImages } from '../src/agents/build-image.ts';
import { cleanCode, findSignInUrl, signInArgs, type SignInProcess } from '../src/agents/claude-sign-in.ts';
import type { Exec, ExecOpts, ExecResult } from '../src/agents/runner.ts';
import { agentImageTag } from '../src/agents/stacks.ts';
import { SetupWork } from '../src/api/setup-work.ts';
import type { FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { createServer } from '../src/server.ts';
import { FactoryService } from '../src/service.ts';
import { isKeyName } from '../src/setup/env-file-edit.ts';
import { FakeHost, project } from './helpers.ts';

const TOKEN = `sk-ant-oat01-${'a1B2_c3-D4'.repeat(8)}`;
const URL1 = 'https://claude.ai/oauth/authorize?code=true&state=abc';
// As Claude Code 2.1 prints it: moves along the line instead of spaces, and a link escape.
const PROMPT = `\x1b[2GBrowser\x1b[10Gdidn't\x1b[17Gopen?\r\r\n\x1b]8;id=1;${URL1}\x07\x1b[38;5;248m${URL1}\x1b[39m\x1b]8;;\x07\r\r\n\x1b[2GPaste\x1b[8Gcode\x1b[13Ghere\r\r\n`;
const REFUSED = "OAuth error: That code wasn't accepted.\r\r\n\x1b[2GPress\x1b[8G\x1b[1mEnter\x1b[22m to\x1b[17Gretry\r\r\n";

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean) => {
  for (let i = 0; i < 400 && !f(); i++) await tick();
  assert.ok(f(), 'timed out');
};

class FakeDocker {
  up = true;
  images = new Set<string>();
  calls: string[][] = [];
  builds: { opts: ExecOpts; end: (r: Partial<ExecResult>) => void }[] = [];
  exec: Exec = async (_cmd, args, opts = {}) => {
    this.calls.push(args);
    const r = (code: number): ExecResult => ({ code, stdout: '', stderr: '', timedOut: false });
    if (args[0] === 'info') return r(this.up ? 0 : 1);
    if (args[0] === 'image') return r(this.images.has(args[2]) ? 0 : 1);
    if (args[0] === 'build') return new Promise((resolve) => this.builds.push({ opts, end: (x) => {
      if (!x.code) this.images.add(args[2]);
      resolve({ ...r(0), ...x });
    } }));
    return r(0);
  };
}

class FakeClaude extends EventEmitter {
  typed: string[] = [];
  killed = false;
  stdin = { write: (s: string) => this.typed.push(s), on: () => {} };
  stdout = Object.assign(new EventEmitter(), { setEncoding: () => {} });
  stderr = Object.assign(new EventEmitter(), { setEncoding: () => {} });
  kill() {
    this.killed = true;
  }
  say(s: string) {
    this.stdout.emit('data', s);
  }
}

async function setup(o: { projects?: FactoryConfig['projects']; env?: Record<string, string>; deployment?: 'individual' | 'team'; timeoutMs?: number } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const cfg: FactoryConfig = { home, deployment: o.deployment ?? 'individual', projects: o.projects ?? [] };
  const service = new FactoryService(cfg, ledger, { hostFor: () => new FakeHost(), log: () => {}, tasks: null });
  const docker = new FakeDocker();
  const env: Record<string, string | undefined> = o.env ?? {};
  const runs: FakeClaude[] = [];
  const work = new SetupWork(service, {
    exec: docker.exec,
    env,
    signIn: { enterAfterMs: 1, settleMs: 10, timeoutMs: o.timeoutMs, start: () => { const c = new FakeClaude(); runs.push(c); return c as unknown as SignInProcess; } },
  });
  return { home, ledger, service, docker, env, runs, work, envText: () => (fs.existsSync(path.join(home, '.env')) ? fs.readFileSync(path.join(home, '.env'), 'utf8') : '') };
}

describe('building the agents\' images', () => {
  it('builds one image per toolchain in use, the default one before any project, and none set by hand', () => {
    const p = (id: string, agent: object) => project(id, { pipeline: true, agent });
    assert.deepEqual(wantedImages({ projects: [project('off')] }).images.map((i) => i.tag), [agentImageTag({ stack: 'node' })]);
    const w = wantedImages({ projects: [p('a', { stack: 'go' }), p('b', { stack: 'go' }), p('c', { image: 'mine:1' })] });
    assert.deepEqual(w.images.map((i) => i.projects), [['a', 'b']]);
    assert.deepEqual(w.byHand, [{ project: 'c', image: 'mine:1' }]);
  });

  it('runs one build however often it is asked, shows its step, and stops with Masna', async () => {
    const s = await setup();
    const first = s.work.startBuild();
    assert.equal(s.work.startBuild(), first);
    await until(() => s.docker.builds.length === 1);
    s.docker.builds[0].opts.onOutput!('#7 [2/6] RUN npm ci\n');
    assert.equal(s.work.view().build!.step, '[2/6] RUN npm ci');
    s.work.stop();
    assert.equal(s.docker.builds[0].opts.signal!.aborted, true);
    s.docker.builds[0].end({});
    assert.equal(await first, null);
    assert.equal(s.docker.builds.length, 1);
    assert.equal(s.work.view().build!.status, 'done');
  });

  it('keeps the end of what Docker said when it fails, and can be tried again', async () => {
    const s = await setup();
    const b = s.work.startBuild();
    await until(() => s.docker.builds.length === 1);
    s.docker.builds[0].end({ code: 1, stderr: `${'x'.repeat(5000)}E: no network` });
    assert.match((await b)!, /could not build/);
    const v = s.work.view().build!;
    assert.equal(v.status, 'failed');
    assert.ok(v.log!.endsWith('E: no network') && v.log!.length <= 2000);
    s.docker.up = false;
    assert.match((await s.work.startBuild())!, /Docker is not running/);
  });
});

describe('signing in to Claude from the dashboard', () => {
  it('runs in the image with a terminal of its own, as this user, with nothing mounted', () => {
    const a = signInArgs('img:1', '501:20', 'sf-login-x');
    assert.ok(!a.includes('-v') && !a.includes('-t') && !a.includes('-it'));
    assert.equal(a[a.indexOf('--user') + 1], '501:20');
    assert.match(a.join(' '), /img:1 script -qefc .*claude setup-token \/dev\/null$/);
  });

  it('reads only Claude\'s own complete link, and takes a code that cannot press keys', () => {
    assert.equal(findSignInUrl(PROMPT), URL1);
    assert.equal(findSignInUrl(`Visit ${URL1}\r\n`), URL1);
    assert.equal(findSignInUrl(`Visit ${URL1}`), null, 'still arriving');
    for (const bad of ['https://claude.ai.evil.com/oauth/authorize', 'https://evil.com/oauth/claude.ai', 'http://claude.ai/oauth/authorize', 'https://claude.ai@evil.com/oauth/x']) assert.equal(findSignInUrl(`${bad} \n`), null, bad);
    assert.equal(cleanCode('  abc#def-123\n'), 'abc#def-123');
    for (const bad of ['', 'two words', 'abcdef\rmore', 'abc\x1b[Adef', 7]) assert.equal(cleanCode(bad), null);
  });

  it('builds the image first, survives a wrong code, and saves the token without showing it', async () => {
    const s = await setup();
    s.work.signIn.start();
    s.work.signIn.start(); // a second tab
    await until(() => s.docker.builds.length === 1);
    assert.equal(s.work.signIn.view!.status, 'preparing');
    s.docker.builds[0].end({});
    await until(() => s.runs.length === 1);
    const claude = s.runs[0];
    assert.match(s.work.signIn.code('abcdef#1')!, /not waiting/);
    claude.say(PROMPT);
    assert.deepEqual(s.work.signIn.view, { status: 'waiting', url: URL1, error: null });

    assert.equal(s.work.signIn.code('wrong-code#1'), null);
    assert.match(s.work.signIn.code('wrong-code#1')!, /not waiting/, 'the second tab cannot send it twice');
    await until(() => claude.typed.length === 2);
    assert.deepEqual(claude.typed, ['wrong-code#1', '\r'], 'Enter is typed on its own: together they count as a paste');
    claude.say(REFUSED);
    assert.equal(claude.typed.at(-1), '\r');
    claude.say(PROMPT);
    assert.equal(s.work.signIn.view!.status, 'waiting');
    assert.match(s.work.signIn.view!.error!, /did not accept that code/);

    assert.equal(s.work.signIn.code('good-code#2'), null);
    claude.say(`Your OAuth token:\r\r\n${TOKEN.slice(0, 60)}`);
    claude.say(`${TOKEN.slice(60)}\r\r\n\r\r\nStore this token`);
    await until(() => s.work.signIn.view!.status === 'done');
    assert.equal(s.env.CLAUDE_CODE_OAUTH_TOKEN, TOKEN, 'whole, and in use without a restart');
    assert.match(s.envText(), new RegExp(TOKEN));
    assert.ok(!JSON.stringify([s.work.view(), await s.ledger.events({ limit: 20 })]).includes(TOKEN.slice(0, 30)));
    assert.equal(s.runs.length, 1);
  });

  it('stops the container on cancel and after the time limit, and says when it ended early', async () => {
    const s = await setup({ timeoutMs: 60 });
    s.docker.images.add(agentImageTag({ stack: 'node' }));
    const killed = () => s.docker.calls.filter((c) => c[0] === 'kill').length;
    s.work.signIn.start();
    await until(() => s.runs.length === 1);
    s.work.signIn.cancel();
    assert.equal(s.work.signIn.view, null);
    assert.ok(s.runs[0].killed);
    assert.equal(killed(), 1);
    s.runs[0].say(PROMPT);
    assert.equal(s.work.signIn.view, null, 'late output changes nothing');

    s.work.signIn.start();
    await until(() => s.work.signIn.view?.status === 'failed');
    assert.match(s.work.signIn.view!.error!, /Masna stopped it/);
    assert.equal(killed(), 2);

    s.work.signIn.start();
    await until(() => s.runs.length === 3);
    s.runs[2].emit('close', 127);
    await until(() => s.work.signIn.view?.status === 'failed');
    assert.match(s.work.signIn.view!.error!, /before it showed a link/);
  });

  it('says so when Docker is not running', async () => {
    const s = await setup();
    s.docker.up = false;
    s.work.signIn.start();
    await until(() => s.work.signIn.view?.status === 'failed');
    assert.match(s.work.signIn.view!.error!, /Docker is not running/);
  });
});

describe('saving a key from the dashboard', () => {
  it('never takes a name that could change how Masna runs', () => {
    for (const n of ['CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY', 'LINEAR_API_KEY', 'GITHUB_TOKEN', 'MASNA_BOARD_TOKEN', 'MASNA_ANTHROPIC_API_KEY', 'ACME_LINEAR_KEY']) assert.ok(isKeyName(n), n);
    for (const n of ['PATH', 'HOME', 'NODE_OPTIONS', 'NODE_AUTH_TOKEN', 'LD_PRELOAD', 'DOCKER_HOST', 'GIT_SSH_COMMAND', 'MASNA_HOME', 'MASNA_USER', 'MASNA_APP_PRIVATE_KEY', 'MASNA_WEBHOOK_SECRET', 'MASNA_DASHBOARD_PASSWORD', 'MASNA_KILL_SWITCH', 'HTTPS_PROXY', 'path', 'A=B']) assert.ok(!isKeyName(n), n);
  });

  it('takes only what the checks ask for, even when masna.yml names something else', async () => {
    const linear = { apiKeyEnv: 'LINEAR_API_KEY', team: 'ENG', label: 'masna', states: {} } as any;
    const s = await setup({ projects: [project('web', { pipeline: true, tokenEnv: 'PATH', writeTokenEnv: 'NODE_OPTIONS', linear })], env: { OPENAI_API_KEY: '' } });
    for (const n of ['PATH', 'NODE_OPTIONS', 'MASNA_HOME', 'OTHER_TOKEN', '__proto__', 5]) assert.equal((await s.work.saveKey(n, 'v'))!.status, 400);
    for (const v of ['', '  ', 'a\nPATH=/x', 'a\r', 'a\u0000b', undefined]) assert.equal((await s.work.saveKey('LINEAR_API_KEY', v))!.status, 400);
    assert.match((await s.work.saveKey('CLAUDE_CODE_OAUTH_TOKEN', 'the-code#not-the-token'))!.error, /sk-ant-oat/);
    assert.equal(s.envText(), '');
    assert.equal(await s.work.saveKey('LINEAR_API_KEY', ' lin_secret '), null);
    assert.equal(s.envText(), 'LINEAR_API_KEY=lin_secret\n');
    assert.equal(s.env.LINEAR_API_KEY, 'lin_secret');
    assert.equal(await s.work.saveKey('LINEAR_API_KEY', 'lin_new'), null, 'one Masna stored can be replaced');
  });

  it('takes the key of every agent Masna supports before a project uses it, and no other name', async () => {
    const s = await setup({ projects: [project('web', { pipeline: true })] });
    for (const n of ['OPENAI_API_KEY', 'OPENCODE_API_KEY', 'LINEAR_API_KEY']) assert.equal(await s.work.saveKey(n, 'k'), null, n);
    assert.equal(s.envText(), 'OPENAI_API_KEY=k\nOPENCODE_API_KEY=k\nLINEAR_API_KEY=k\n');
    for (const n of ['OPENAI_BASE_URL', 'OPENAI_API_KEY2', 'GEMINI_API_KEY']) assert.equal((await s.work.saveKey(n, 'k'))!.status, 400, n);
    const own = await setup({ projects: [project('web', { pipeline: true, agent: { runner: 'codex', credentialEnv: 'ACME_OPENAI_KEY' } })] });
    assert.equal(await own.work.saveKey('ACME_OPENAI_KEY', 'k'), null, 'the name the project gave it');
  });

  it('leaves a variable exported where Masna started alone', async () => {
    const s = await setup({ env: { CLAUDE_CODE_OAUTH_TOKEN: 'from-the-shell' } });
    assert.equal((await s.work.saveKey('CLAUDE_CODE_OAUTH_TOKEN', TOKEN))!.status, 409);
    assert.equal(s.env.CLAUDE_CODE_OAUTH_TOKEN, 'from-the-shell');
  });
});

describe('setup over HTTP', () => {
  const serve = async (deployment: 'individual' | 'team', actor?: string) => {
    const s = await setup({ deployment });
    const server = createServer({ service: s.service, dbKind: 'sqlite', setupWork: s.work, actor } as any);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const session = async () => (await fetch(`${base}/api/session`)).json() as Promise<any>;
    const { csrf } = await session();
    const post = async (p: string, body: object = {}, headers: Record<string, string> = {}) => {
      const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf, origin: base, ...headers }, body: JSON.stringify(body) });
      return { status: r.status, text: await r.text() };
    };
    return { ...s, base, post, session, close: () => server.close() };
  };
  const PATHS = ['/api/setup/build-image', '/api/setup/claude/start', '/api/setup/claude/code', '/api/setup/claude/cancel', '/api/setup/key', '/api/setup/approver'];

  it('needs the CSRF token, the same origin and a POST', async () => {
    const s = await serve('individual');
    try {
      for (const p of PATHS) {
        assert.equal((await s.post(p, {}, { 'x-csrf-token': 'no' })).status, 403, p);
        assert.equal((await s.post(p, {}, { origin: 'http://evil.test' })).status, 403, p);
        assert.equal((await fetch(s.base + p)).status, 404, p);
      }
      assert.deepEqual(s.docker.calls, []);
    } finally {
      s.close();
    }
  });

  it('is refused in a team deployment, with the reason', async () => {
    const s = await serve('team');
    try {
      for (const p of PATHS) {
        const r = await s.post(p, { name: 'CLAUDE_CODE_OAUTH_TOKEN', value: TOKEN, email: 'a@b.co' });
        assert.equal(r.status, 403, p);
        assert.match(r.text, /team deployment/);
      }
      assert.equal(s.envText(), '');
      assert.deepEqual(s.docker.calls, []);
    } finally {
      s.close();
    }
  });

  it('saves a key without answering it, and tells the open tabs', async () => {
    const s = await serve('individual');
    try {
      const ac = new AbortController();
      const stream = (await fetch(`${s.base}/api/events`, { signal: ac.signal })).body!.getReader();
      const r = await s.post('/api/setup/key', { name: 'CLAUDE_CODE_OAUTH_TOKEN', value: TOKEN });
      assert.equal(r.status, 200, r.text);
      assert.ok(!r.text.includes('sk-ant'));
      let seen = '';
      while (!seen.includes('"setup"')) seen += new TextDecoder().decode((await stream.read()).value);
      assert.ok(!seen.includes('sk-ant'));
      ac.abort();
      assert.ok((await s.ledger.events({ limit: 5 })).some((e) => e.type === 'config.key_saved'));
    } finally {
      s.close();
    }
  });

  it('takes the approver\'s email only while nobody is known', async () => {
    const s = await serve('individual');
    try {
      assert.equal((await s.post('/api/setup/approver', { email: 'not an email' })).status, 400);
      assert.equal((await s.post('/api/setup/approver', { email: 'me@example.com' })).status, 200);
      assert.equal((await s.session()).actor, 'me@example.com');
      assert.equal((await s.session()).can.approve, true);
      assert.equal(s.envText(), 'MASNA_USER=me@example.com\n');
      assert.equal((await s.post('/api/setup/approver', { email: 'other@example.com' })).status, 409);
    } finally {
      s.close();
    }
    const known = await serve('individual', 'git@example.com');
    try {
      assert.equal((await known.post('/api/setup/approver', { email: 'other@example.com' })).status, 409);
    } finally {
      known.close();
    }
  });
});

describe('the first start', () => {
  const start = async (home: string) => {
    const probe = net.createServer().listen(0, '127.0.0.1');
    await new Promise((r) => probe.once('listening', r));
    const port = (probe.address() as AddressInfo).port;
    await new Promise((r) => probe.close(r));
    const { MASNA_DEPLOYMENT: _d, ...env } = process.env;
    const child = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'src', 'cli.ts'), 'serve', '--port', String(port), '--poll', '0'], { env: { ...env, MASNA_HOME: home }, stdio: 'ignore' });
    try {
      for (let i = 0; i < 300; i++) {
        if (await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok, () => false)) return;
        await tick(100);
      }
      assert.fail('did not start');
    } finally {
      const gone = new Promise((r) => child.once('exit', r));
      child.kill();
      await gone;
    }
  };

  it('creates masna.yml in an empty folder, and leaves one that is there alone', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    const file = path.join(home, 'masna.yml');
    await start(home);
    assert.match(fs.readFileSync(file, 'utf8'), /^deployment: individual$/m);
    fs.writeFileSync(file, '# mine\ndeployment: individual\nprojects: []\n');
    await start(home);
    assert.match(fs.readFileSync(file, 'utf8'), /^# mine/);
  });
});
