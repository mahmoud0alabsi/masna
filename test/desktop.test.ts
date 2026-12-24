// The Mac app's own logic. Everything that needs Electron itself is in desktop/src/main.ts.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, it } from 'node:test';
import { Engine, type Child } from '../desktop/src/engine.ts';
import { askHealth, DEFAULT_PORT, findEngine, freePort, homeId } from '../desktop/src/find-engine.ts';
import { linkTarget } from '../desktop/src/links.ts';
import { masnaFolderIn, readSettings, writeSettings } from '../desktop/src/settings.ts';
import { toolPath } from '../desktop/src/tool-path.ts';
import { homeId as engineHomeId } from '../src/names.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'masna-desktop-'));

describe('desktop: finding docker and git', () => {
  it('adds the usual folders to the bare PATH Finder gives, ahead of the system ones', () => {
    const p = toolPath('/usr/bin:/bin:/usr/sbin:/sbin', '/Users/me').split(':');
    assert.ok(p.indexOf('/opt/homebrew/bin') < p.indexOf('/usr/bin'));
    assert.ok(p.includes('/usr/local/bin') && p.includes('/Users/me/.docker/bin') && p.includes('/Users/me/.orbstack/bin'));
    assert.deepEqual(toolPath(undefined, '/Users/me').split(':'), p);
  });
  it('keeps a terminal\'s own order, without repeats', () => {
    const p = toolPath('/my/tools:/usr/local/bin:/usr/bin', '/Users/me').split(':');
    assert.deepEqual(p.slice(0, 3), ['/my/tools', '/usr/local/bin', '/usr/bin']);
    assert.equal(new Set(p).size, p.length);
  });
});

describe('desktop: links', () => {
  const origin = 'http://127.0.0.1:4600';
  it('keeps the dashboard in the window and sends the rest to the browser', () => {
    assert.equal(linkTarget(`${origin}/p/web/prs/9`, origin), 'window');
    assert.equal(linkTarget('https://github.com/a/b/pull/1', origin), 'browser');
    assert.equal(linkTarget(`${origin}/github-app/new?name=x`, origin), 'browser');
    assert.equal(linkTarget('http://127.0.0.1:9999/', origin), 'browser');
  });
  it('opens nothing else', () => {
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'vscode://x', 'nope']) assert.equal(linkTarget(bad, origin), 'nowhere');
  });
});

describe('desktop: finding a running Masna', () => {
  const home = '/Users/me/.masna';
  const other = { ok: true, app: 'masna', home: homeId('/elsewhere') };
  it('names a home the same way as the engine', () => assert.equal(homeId(home), engineHomeId(home)));
  it('joins the one on the usual port, until the person picks another folder', async () => {
    const ask = async (port: number) => (port === DEFAULT_PORT ? other : null);
    assert.equal(await findEngine({ home, chosen: false, ask }), DEFAULT_PORT);
    assert.equal(await findEngine({ home, chosen: true, ask }), null);
  });
  it('joins an older Masna, which does not say its folder', async () => {
    assert.equal(await findEngine({ home, chosen: true, ask: async () => ({ ok: true, deployment: 'individual', db: 'sqlite' }) }), DEFAULT_PORT);
  });
  it('finds this folder\'s engine on the port it noted', async () => {
    const h = tmp();
    fs.writeFileSync(path.join(h, 'serve.json'), '{"port":5123}');
    assert.equal(await findEngine({ home: h, chosen: true, ask: async (p) => (p === 5123 ? { ok: true, app: 'masna', home: homeId(h) } : null) }), 5123);
    assert.equal(await findEngine({ home: h, chosen: false, ask: async (p) => (p === 5123 ? other : null) }), null, 'the port may belong to another folder by now');
  });
  it('does not take another program for Masna', async () => {
    const answer = (body: unknown) => (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
    assert.equal(await askHealth(1, answer({ ok: true })), null);
    assert.equal(await askHealth(1, answer({ ok: true, app: 'other', deployment: 'x', db: 'y' })), null);
    assert.ok(await askHealth(1, answer({ ok: true, app: 'masna' })));
  });
  it('uses another port when the usual one is taken', async () => {
    const s = net.createServer();
    const taken = await new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as net.AddressInfo).port)));
    const port = await freePort(taken);
    assert.notEqual(port, taken);
    s.close();
  });
});

describe('desktop: the Masna folder', () => {
  it('accepts .masna, a folder with Masna data, or the folder around it', () => {
    const has = (...files: string[]) => (p: string) => files.includes(p);
    assert.deepEqual(masnaFolderIn('/r/.masna', has('/r/.masna/masna.yml')), { home: '/r/.masna', isNew: false });
    assert.deepEqual(masnaFolderIn('/r', has('/r/.masna/ledger.db')), { home: '/r/.masna', isNew: false });
    assert.deepEqual(masnaFolderIn('/data', has('/data/masna.yml')), { home: '/data', isNew: false });
    assert.deepEqual(masnaFolderIn('/r', has()), { home: '/r/.masna', isNew: true });
  });
  it('remembers it, and survives a broken settings file', () => {
    const file = path.join(tmp(), 'x', 'settings.json');
    writeSettings(file, { home: '/r/.masna', window: { width: 900, height: 700 } });
    assert.deepEqual(readSettings(file), { home: '/r/.masna', window: { width: 900, height: 700 } });
    fs.writeFileSync(file, '{"home": 3');
    assert.deepEqual(readSettings(file), {});
  });
});

class FakeChild extends EventEmitter implements Child {
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  kill(): boolean {
    this.killed = true;
    setImmediate(() => this.emit('exit', 0));
    return true;
  }
}

describe('desktop: the engine it starts', () => {
  const setup = () => {
    const child = new FakeChild();
    const seen: { file?: string; args?: string[]; env?: Record<string, string> } = {};
    const crashes: string[] = [];
    const logFile = path.join(tmp(), 'logs', 'engine.log');
    const o = {
      fork: (file: string, args: string[], f: { env: Record<string, string> }) => {
        Object.assign(seen, { file, args, env: f.env });
        return child;
      },
      cli: '/engine/dist/cli.js', home: '/h', port: 4600, env: { PATH: '/x' }, logFile, onCrash: (m: string) => void crashes.push(m),
    };
    return { child, seen, crashes, o };
  };

  it('serves this computer only, from the chosen folder, and stops without calling it a crash', async () => {
    const { child, seen, crashes, o } = setup();
    let asked = 0;
    const e = await Engine.start({ ...o, ask: async () => ++asked > 2 });
    assert.deepEqual(seen.args, ['serve', '--host', '127.0.0.1', '--port', '4600']);
    assert.deepEqual(seen.env, { PATH: '/x', MASNA_HOME: '/h', MASNA_DESKTOP: '1' });
    await e.stop();
    assert.equal(child.killed, true);
    assert.deepEqual(crashes, []);
  });
  it('says what the engine printed when it cannot start', async () => {
    const { child, o } = setup();
    setTimeout(() => {
      child.stderr.write('masna.yml: bad mode');
      setImmediate(() => child.emit('exit', 1));
    }, 20);
    await assert.rejects(Engine.start({ ...o, ask: async () => null }), /bad mode/);
  });
  it('gives up on one that never answers', async () => {
    const { child, o } = setup();
    await assert.rejects(Engine.start({ ...o, ask: async () => null, timeoutMs: 50 }), /did not answer/);
    assert.equal(child.killed, true);
  });
  it('reports a crash after the start', async () => {
    const { child, crashes, o } = setup();
    await Engine.start({ ...o, ask: async () => true });
    child.emit('exit', 1);
    await new Promise((r) => setImmediate(r));
    assert.equal(crashes.length, 1);
  });
});
