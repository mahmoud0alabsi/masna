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
import { AT_LOGIN, autostartFile, setStartAtLogin, startsAtLogin } from '../desktop/src/login.ts';
import { countLabel, menuRows, NewsDesk } from '../desktop/src/menu-bar.ts';
import { KEPT_THEME, masnaFolderIn, pageBackground, readSettings, THEME_KEY, themeChoice, writeSettings } from '../desktop/src/settings.ts';
import { DOWN, QUEUE_PAGE, readStatus, setAutoMerge, STARTING, StatusWatcher, type Fetch, type ItemsAnswer, type Need, type ProjectAnswer, type QueueAnswer, type Status } from '../desktop/src/status.ts';
import { isDashboard, menuStrip, switchChange, SWITCHES } from '../desktop/src/switches.ts';
import { engineEnv, toolPath } from '../desktop/src/tool-path.ts';
import { goWhere, LIGHTS, lightsAt, titleBar, TOP_ROW, topMode, WINDOW_TOP } from '../desktop/src/window-top.ts';
import { hasTray, trayComesUp } from '../desktop/src/tray-host.ts';
import { debFor, DMG, downloadFor, EXE, isNewer, newestRelease } from '../desktop/src/updates.ts';
import type { OrchestrationView, ProjectSummary, QueueView } from '../src/api/types.ts';
import { homeId as engineHomeId } from '../src/names.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'masna-desktop-'));

describe('desktop: finding docker and git', () => {
  it('adds the usual folders to the bare PATH Finder gives, ahead of the system ones', () => {
    const p = toolPath({ PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }, '/Users/me', 'darwin').split(':');
    assert.ok(p.indexOf('/opt/homebrew/bin') < p.indexOf('/usr/bin'));
    assert.ok(p.includes('/usr/local/bin') && p.includes('/Users/me/.docker/bin') && p.includes('/Users/me/.orbstack/bin'));
    assert.deepEqual(toolPath({}, '/Users/me', 'darwin').split(':'), p);
  });
  it('keeps a terminal\'s own order, without repeats', () => {
    const p = toolPath({ PATH: '/my/tools:/usr/local/bin:/usr/bin' }, '/Users/me', 'darwin').split(':');
    assert.deepEqual(p.slice(0, 3), ['/my/tools', '/usr/local/bin', '/usr/bin']);
    assert.equal(new Set(p).size, p.length);
  });
  it('knows where Docker and Git are on Windows, and gives the engine one PATH', () => {
    const env = { Path: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', X: '1', gone: undefined };
    const got = engineEnv({ ...env, PATH: env.Path }, 'C:\\Users\\me', 'win32');
    assert.deepEqual(Object.keys(got).filter((k) => k.toUpperCase() === 'PATH'), ['PATH']);
    const p = got.PATH.split(';');
    assert.equal(p[0], 'C:\\Windows');
    for (const at of ['C:\\Program Files\\Docker\\Docker\\resources\\bin', 'C:\\Program Files\\Git\\cmd', 'C:\\Users\\me\\AppData\\Local\\Programs\\Git\\cmd']) assert.ok(p.includes(at), at);
    assert.equal(got.X, '1');
    assert.ok(!('gone' in got));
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
    // The port of last time comes first, so the dashboard keeps its address; then the usual one, then any.
    const last = await freePort(0);
    assert.equal(await freePort(last, taken), last);
    assert.equal(await freePort(taken, last), last);
    assert.ok(![taken, last].includes(await freePort(taken, taken)));
    s.close();
    const main = fs.readFileSync(path.join(import.meta.dirname, '..', 'desktop/src/main.ts'), 'utf8');
    assert.ok(main.includes('port: await freePort(...(settings.port ? [settings.port] : []), DEFAULT_PORT),'));
    assert.ok(main.includes('if (e.port !== settings.port) save({ port: e.port });'));
  });
  it('remembers the port, and only one a program may listen on', () => {
    const file = path.join(tmp(), 'settings.json');
    writeSettings(file, { port: 51234 });
    assert.deepEqual(readSettings(file), { port: 51234 });
    for (const bad of ['80', '0', '70000', '4600.5', '"4600"', 'null']) {
      fs.writeFileSync(file, `{"port": ${bad}}`);
      assert.deepEqual(readSettings(file), {});
    }
  });
});

describe('desktop: the Masna folder', () => {
  it('accepts .masna, a folder with Masna data, or the folder around it', () => {
    const has = (...files: string[]) => (p: string) => files.includes(p);
    const at = path.join('/r', '.masna');
    assert.deepEqual(masnaFolderIn(at, has(path.join(at, 'masna.yml'))), { home: at, isNew: false });
    assert.deepEqual(masnaFolderIn('/r', has(path.join(at, 'ledger.db'))), { home: at, isNew: false });
    assert.deepEqual(masnaFolderIn('/data', has(path.join('/data', 'masna.yml'))), { home: '/data', isNew: false });
    assert.deepEqual(masnaFolderIn('/r', has()), { home: at, isNew: true });
  });
  it('remembers it, and survives a broken settings file', () => {
    const file = path.join(tmp(), 'x', 'settings.json');
    writeSettings(file, { home: '/r/.masna', window: { width: 900, height: 700 }, notify: false });
    assert.deepEqual(readSettings(file), { home: '/r/.masna', window: { width: 900, height: 700 }, notify: false });
    fs.writeFileSync(file, '{"home": 3');
    assert.deepEqual(readSettings(file), {});
  });
});

class FakeChild extends EventEmitter implements Child {
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  told: unknown[] = [];
  postMessage(message: unknown): void {
    this.told.push(message);
    setImmediate(() => this.emit('exit', 0));
  }
  kill(): boolean {
    this.killed = true;
    setImmediate(() => this.emit('exit', 0));
    return true;
  }
}

describe('desktop: the dashboard\'s theme', () => {
  const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, '..', file), 'utf8');
  it('reads the choice from where the dashboard keeps it', () => {
    assert.ok(read('dashboard/lib/theme.ts').includes(`export const THEME_KEY = '${THEME_KEY}';`));
    assert.ok(read('desktop/src/preload.cts').includes(`const THEME_KEY = '${THEME_KEY}';`));
    assert.equal(themeChoice('dark'), 'dark');
    assert.equal(themeChoice('light'), 'light');
    for (const other of ['system', null, undefined, 3, 'DARK']) assert.equal(themeChoice(other), 'system');
  });
  it('gives the window the page\'s own background', () => {
    const css = read('dashboard/app/globals.css');
    const bg = (theme: string) => new RegExp(`:root\\[data-theme="${theme}"\\] \\{[^}]*?--bg: (#[0-9a-f]{6});`).exec(css)?.[1];
    assert.equal(pageBackground(true), bg('dark'));
    assert.equal(pageBackground(false), bg('light'));
  });
  it('remembers Dark or Light, and nothing for System', () => {
    const file = path.join(tmp(), 'settings.json');
    writeSettings(file, { theme: 'dark' });
    assert.deepEqual(readSettings(file), { theme: 'dark' });
    fs.writeFileSync(file, '{"theme": "system"}');
    assert.deepEqual(readSettings(file), {});
  });
  it('hands the remembered theme to a page that has none, before the page reads it', () => {
    const preload = read('desktop/src/preload.cts');
    assert.ok(preload.includes(`const KEPT_THEME = '${KEPT_THEME}';`));
    // The preload's own code: what it would do in a page, with that page's storage and the app's answer.
    const body = /\ntry \{\n([\s\S]*?)\n\} catch \{/.exec(preload)?.[1] ?? '';
    const hand = (stored: string | null, kept: unknown): { now: string | null; asked: number } => {
      const page = new Map<string, string>(stored === null ? [] : [[THEME_KEY, stored]]);
      let asked = 0;
      const localStorage = { getItem: (k: string) => page.get(k) ?? null, setItem: (k: string, v: string) => void page.set(k, v) };
      const ipcRenderer = { sendSync: (channel: string) => (asked++, channel === KEPT_THEME ? kept : undefined) };
      new Function('localStorage', 'ipcRenderer', 'THEME_KEY', 'KEPT_THEME', body.replace('const kept: unknown', 'const kept'))(localStorage, ipcRenderer, THEME_KEY, KEPT_THEME);
      return { now: page.get(THEME_KEY) ?? null, asked };
    };
    assert.deepEqual(hand(null, 'dark'), { now: 'dark', asked: 1 });
    assert.deepEqual(hand(null, 'light'), { now: 'light', asked: 1 });
    assert.deepEqual(hand(null, null), { now: null, asked: 1 });
    assert.deepEqual(hand(null, 'pink'), { now: null, asked: 1 });
    // What the person picked on this address stays, System too.
    assert.deepEqual(hand('system', 'dark'), { now: 'system', asked: 0 });
    assert.deepEqual(hand('light', 'dark'), { now: 'light', asked: 0 });
    // It runs as the preload starts, ahead of the page's scripts, not once the page is read.
    assert.ok(preload.indexOf('ipcRenderer.sendSync(KEPT_THEME)') < preload.indexOf("addEventListener('DOMContentLoaded'"));
    // The app always answers, or the page would wait for ever; only its own dashboard gets the theme.
    const answer = /ipcMain\.on\(KEPT_THEME, \(e\) => \{([\s\S]*?)\n    \}\);/.exec(read('desktop/src/main.ts'))?.[1] ?? '';
    assert.match(answer, /isDashboard\(e\.senderFrame\?\.url, origin\)/);
    assert.match(answer, /e\.returnValue = own \? \(settings\.theme \?\? null\) : null;/);
  });
});

describe('desktop: the window\'s menus and the switches in Settings', () => {
  const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, '..', file), 'utf8');
  it('hides the menus until Alt on Linux and Windows, and leaves the Mac alone', () => {
    assert.deepEqual(menuStrip('linux'), { autoHideMenuBar: true });
    assert.deepEqual(menuStrip('win32'), { autoHideMenuBar: true });
    assert.deepEqual(menuStrip('darwin'), {});
    assert.ok(read('desktop/src/main.ts').includes('...menuStrip(),'));
  });
  it('follows the stored theme before the window is made', () => {
    const main = read('desktop/src/main.ts');
    const set = main.indexOf('nativeTheme.themeSource = themeChoice(settings.theme);');
    assert.ok(set > 0 && set < main.indexOf("return connect('/')") && set < main.indexOf('return connect(null)'));
  });
  it('lets the page change Notifications and Start at Login, to on or off, and nothing else', () => {
    assert.deepEqual(switchChange('notify', false), { name: 'notify', on: false });
    assert.deepEqual(switchChange('login', true), { name: 'login', on: true });
    for (const [name, on] of [['home', true], ['theme', 'dark'], ['notify', 'false'], ['login', 1], ['notify', undefined], [null, true], ['__proto__', true]]) assert.equal(switchChange(name, on), null);
  });
  it('answers only the dashboard this window shows', () => {
    const origin = 'http://127.0.0.1:4600';
    assert.ok(isDashboard(`${origin}/settings#app`, origin));
    for (const other of ['http://127.0.0.1:4601/settings', 'http://localhost:4600/settings', 'https://127.0.0.1:4600/', 'https://example.com/', 'about:blank', 'file:///x', '', undefined, 7]) assert.equal(isDashboard(other, origin), false);
    assert.equal(isDashboard(`${origin}/`, ''), false);
  });
  it('gives the page its calls under the names the app answers to, and no more', () => {
    const preload = read('desktop/src/preload.cts');
    assert.ok(preload.includes(`const SWITCHES = { get: '${SWITCHES.get}', set: '${SWITCHES.set}', changed: '${SWITCHES.changed}' } as const;`));
    const bridge = /exposeInMainWorld\('masnaDesktop', \{([\s\S]*?)\n\}\);/.exec(preload)?.[1] ?? '';
    assert.deepEqual([...bridge.matchAll(/^  (\w+): /gm)].map((m) => m[1]), ['switches', 'setSwitch', 'onSwitches', 'windowTop', 'onWindowTop', 'goBack', 'goForward']);
    assert.equal(preload.match(/exposeInMainWorld/g)?.length, 1);
    // What the dashboard looks for (dashboard/lib/desktopApp.ts).
    assert.ok(read('dashboard/lib/desktopApp.ts').includes('masnaDesktop'));
  });
});

describe('desktop: the window\'s top', () => {
  const read = (file: string) => fs.readFileSync(path.join(import.meta.dirname, '..', file), 'utf8');
  it('has no title bar on a Mac, with the buttons of macOS in the middle of the row the page keeps for them', () => {
    assert.deepEqual(titleBar('darwin'), { titleBarStyle: 'hidden', trafficLightPosition: { x: 16, y: 20 } });
    assert.deepEqual(lightsAt(), { x: LIGHTS.x, y: TOP_ROW.top + (TOP_ROW.height - LIGHTS.size) / 2 });
    assert.ok(read('desktop/src/main.ts').includes('...titleBar(),'));
  });
  it('keeps the title bar of the system on Linux and Windows', () => {
    assert.deepEqual(titleBar('linux'), {});
    assert.deepEqual(titleBar('win32'), {});
  });
  it('tells the page to leave room only on a Mac, and none in full screen', () => {
    assert.equal(topMode(false, 'darwin'), 'inset');
    assert.equal(topMode(true, 'darwin'), 'full');
    for (const other of ['linux', 'win32']) for (const full of [false, true]) assert.equal(topMode(full, other), null);
  });
  it('has the row and the buttons where the dashboard thinks they are', () => {
    // The dashboard's own copy (dashboard/lib/windowTop.ts), which its styles and tests go by.
    const page = read('dashboard/lib/windowTop.ts');
    assert.ok(page.includes(`export const TOP_ROW = { top: ${TOP_ROW.top}, height: ${TOP_ROW.height} } as const;`));
    assert.ok(page.includes(`export const LIGHTS = { x: ${LIGHTS.x}, size: ${LIGHTS.size}, gap: 8 } as const;`));
    assert.ok(page.includes("export type TopMode = 'inset' | 'full' | null;"));
  });
  it('moves in the history only back or forward', () => {
    assert.equal(goWhere('back'), 'back');
    assert.equal(goWhere('forward'), 'forward');
    for (const other of ['reload', 'https://example.com/', -1, 1, null, undefined, {}, ['back']]) assert.equal(goWhere(other), null);
  });
  it('marks the page before it paints, under the names the app answers to', () => {
    const preload = read('desktop/src/preload.cts');
    assert.ok(preload.includes(`const WINDOW_TOP = { now: '${WINDOW_TOP.now}', get: '${WINDOW_TOP.get}', changed: '${WINDOW_TOP.changed}', go: '${WINDOW_TOP.go}' } as const;`));
    assert.ok(preload.includes("const TOP_ATTR = 'data-masna-top';"));
    assert.ok(read('dashboard/lib/windowTop.ts').includes("export const TOP_ATTR = 'data-masna-top';"));
    assert.ok(preload.indexOf('ipcRenderer.sendSync(WINDOW_TOP.now)') < preload.indexOf("addEventListener('DOMContentLoaded'"));
    // The app answers each of them, and checks who asks before it moves.
    const main = read('desktop/src/main.ts');
    for (const name of ['now', 'get', 'go']) assert.ok(main.includes(`(WINDOW_TOP.${name}, `), name);
    assert.ok(main.includes('if (!win || !to || !asks(e)) return;'));
    for (const event of ['enter-full-screen', 'leave-full-screen']) assert.ok(main.includes(`w.on('${event}', tellTop);`));
    for (const event of ['did-navigate', 'did-navigate-in-page']) assert.ok(main.includes(`w.webContents.on('${event}', tellTop);`));
  });
});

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
    await e.stop(false);
    assert.equal(child.killed, true);
    assert.deepEqual(crashes, []);
  });
  it('asks it to stop on Windows, where ending it would cut it off', async () => {
    const { child, crashes, o } = setup();
    const e = await Engine.start({ ...o, ask: async () => true });
    await e.stop(true);
    assert.deepEqual([child.told, child.killed, crashes], [['stop'], false, []]);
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
    assert.ok(child.killed || child.told.length);
  });
  it('reports a crash after the start', async () => {
    const { child, crashes, o } = setup();
    await Engine.start({ ...o, ask: async () => true });
    child.emit('exit', 1);
    await new Promise((r) => setImmediate(r));
    assert.equal(crashes.length, 1);
  });
});

const project = (over: Partial<ProjectAnswer> = {}): ProjectAnswer => ({ id: 'web', mode: 'enforce', killed: false, signals: { needsYou: 0, brokeMain: 0 }, ...over });
const item = (over: Partial<ItemsAnswer['items'][number]>): ItemsAnswer['items'][number] => ({ id: 'task:1', kind: 'task', signal: 'needs_person', title: 'Dark mode', subtitle: 'plan review', task: 1, ...over });
const IDLE: QueueAnswer = { slots: [{ lane: 'jobs', job: {} }, { lane: 'agents', job: null }], agents: [] };

/** A Masna that answers with these. */
const masna = (routes: Record<string, unknown>, seen: { url: string; init?: RequestInit }[] = []): Fetch => async (url, init) => {
  seen.push({ url, init });
  const at = new URL(url).pathname;
  if (!(at in routes)) return new Response('{}', { status: 404 });
  const v = routes[at];
  return v instanceof Response ? v : new Response(JSON.stringify(v));
};
const O = 'http://127.0.0.1:4600';

describe('desktop: what the menu bar knows', () => {
  it('reads the shapes the engine answers with', () => {
    // Types only: a renamed field in the API fails the type check here.
    const same = (p: ProjectSummary, q: QueueView, v: OrchestrationView): [ProjectAnswer, QueueAnswer, ItemsAnswer] => [p, q, v];
    assert.ok(same);
  });
  it('collects who works and what waits, with the page of each', async () => {
    const s = await readStatus(O, masna({
      '/api/projects': [project({ signals: { needsYou: 2, brokeMain: 1 } }), project({ id: 'quiet' })],
      '/api/queue': { slots: [{ lane: 'agents', job: {} }], agents: [{ project: 'web', taskId: 7, title: 'Fix login', role: 'builder' }] },
      '/api/projects/web/orchestration': {
        project: 'web',
        items: [
          item({}),
          item({ id: 'task:2', task: 2, title: 'Search', subtitle: 'stuck: tests fail' }),
          item({ id: 'task:3', task: 3, signal: 'running' }),
          item({ id: 'pr:9', kind: 'pr', task: undefined, pr: 9, title: 'Prices', subtitle: 'needs human · high risk' }),
          item({ id: 'watch:8', kind: 'watch', task: undefined, pr: 8, title: 'Cart', signal: 'broke_main' }),
        ],
      },
    }));
    assert.equal(s.state, 'up');
    assert.equal(s.working, true);
    assert.deepEqual(s.agents, [{ text: 'Fix login (builder)', path: '/p/web/tasks/7' }]);
    assert.deepEqual(s.needs.map((n) => [n.text, n.path]), [
      ['Approve the plan: Dark mode', '/p/web/tasks/1'],
      ['Stuck: Search', '/p/web/tasks/2'],
      ['Look at PR #9: Prices', '/p/web/prs/9'],
      ['Broke main: Cart', '/p/web/prs/8'],
    ]);
  });
  it('opens pages the dashboard still has, at their own address', async () => {
    const s = await readStatus(O, masna({
      '/api/projects': [project({ signals: { needsYou: 1, brokeMain: 0 } })],
      '/api/queue': { slots: [{ lane: 'agents', job: {} }], agents: [{ project: '', taskId: 0, title: 'Agents image', role: 'builder' }, { project: 'web', taskId: 7, title: 'Fix login', role: 'builder' }] },
      '/api/projects/web/orchestration': { project: 'web', items: [item({}), item({ id: 'pr:9', kind: 'pr', task: undefined, pr: 9 })] },
    }));
    assert.equal(s.agents[0].path, QUEUE_PAGE);
    // Each address has a page of its own in the dashboard, not one it only keeps to send old links on
    // (those show a loading page first). Read as text: the engine's tests never import from dashboard/.
    const dashboard = (file: string) => fs.readFileSync(path.join(import.meta.dirname, '..', 'dashboard', file), 'utf8');
    const pageOf = (to: string) => `app${to.split('#')[0].replace('/p/web', '/p/[id]').replace(/\/tasks\/\d+$/, '/tasks/[t]').replace(/\/prs\/\d+$/, '/prs/[n]')}/page.tsx`;
    assert.deepEqual([...s.agents, ...s.needs].map((x) => pageOf(x.path)), ['app/settings/page.tsx', 'app/p/[id]/tasks/[t]/page.tsx', 'app/p/[id]/tasks/[t]/page.tsx', 'app/p/[id]/prs/[n]/page.tsx']);
    for (const x of [...s.agents, ...s.needs]) assert.ok(!dashboard(pageOf(x.path)).includes('<Moved'), x.path);
    assert.ok(dashboard('app/queue/page.tsx').includes('<Moved'), 'the old Queue address only sends on');
    const route = dashboard('lib/route.ts');
    const said = (name: string) => new RegExp(`export const ${name} = '(.+)';`).exec(route)?.[1];
    assert.equal(`${said('COMPUTER_SETTINGS')}#${said('QUEUE_SECTION')}`, QUEUE_PAGE);
  });
  it('knows a short check of a PR from an agent at work', async () => {
    assert.equal((await readStatus(O, masna({ '/api/projects': [], '/api/queue': IDLE }))).working, false);
  });
  it('knows whether auto-merging runs, is stopped, or is held by the environment', async () => {
    const of = async (...projects: ProjectAnswer[]) => (await readStatus(O, masna({ '/api/projects': projects, '/api/queue': IDLE }))).autoMerge;
    assert.equal(await of(project({ mode: 'observe', killed: true, killScope: 'global' })), null);
    assert.equal(await of(project()), 'on');
    assert.equal(await of(project({ killed: true, killScope: 'project' }), project({ id: 'b' })), 'on');
    assert.equal(await of(project({ killed: true, killScope: 'global' })), 'stopped');
    assert.equal(await of(project({ killed: true, killScope: 'env' })), 'env');
  });
  it('tells a locked Masna from one that is gone', async () => {
    assert.equal((await readStatus(O, async () => new Response('{}', { status: 401 }))).state, 'signed-out');
    assert.equal((await readStatus(O, async () => Promise.reject(new Error('refused')))).state, 'down');
  });
  it('stops auto-merging with the session\'s token, and says why when refused', async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    assert.equal(await setAutoMerge(O, false, masna({ '/api/session': { csrf: 't' }, '/api/kill': { ok: true } }, seen)), null);
    assert.equal(seen[1].init?.body, '{"project":"*","on":true}');
    assert.equal(new Headers(seen[1].init?.headers).get('x-csrf-token'), 't');
    assert.equal(await setAutoMerge(O, true, masna({ '/api/session': { csrf: 't' }, '/api/kill': new Response('{"error":"Not here."}', { status: 403 }) })), 'Not here.');
    assert.match((await setAutoMerge(O, true, async () => Promise.reject(new Error('x'))))!, /did not answer/);
  });
  it('looks again when a live event comes, and not after it is stopped', async () => {
    let looks = 0;
    let push!: (s: string) => void;
    const fetch: Fetch = async (url) => {
      if (url.endsWith('/api/events')) return new Response(new ReadableStream({ start: (c) => void (push = (s) => c.enqueue(new TextEncoder().encode(s))) }));
      if (url.endsWith('/api/projects')) looks++;
      return new Response(JSON.stringify(url.endsWith('/api/queue') ? IDLE : []));
    };
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    let told = 0;
    const w = new StatusWatcher({ origin: O, fetch, onStatus: () => told++, everyMs: 60_000, burstMs: 5 });
    await wait(40);
    assert.equal(looks, 1);
    push(': hb\n\n');
    await wait(40);
    assert.equal(looks, 1, 'a heartbeat is not news');
    push('event: change\ndata: {}\n\n');
    push('event: change\ndata: {}\n\n');
    await wait(60);
    assert.equal(looks, 2, 'one look for a burst');
    w.stop();
    push('event: change\ndata: {}\n\n');
    await wait(40);
    assert.equal(looks, 2);
    assert.equal(told, 2);
  });
});

describe('desktop: the menu bar', () => {
  const up: Status = { state: 'up', working: false, agents: [], needs: [], autoMerge: null };
  const need = (n: number): Need => ({ key: `k${n}`, project: 'web', text: `Stuck: task ${n}`, path: `/p/web/tasks/${n}` });
  const needs = (n: number) => Array.from({ length: n }, (_, i) => need(i + 1));
  const labels = (s: Status) => menuRows(s, { notify: true, login: false }).map((r) => r.label);

  it('says in one line what goes on', () => {
    const agent = { text: 'x', path: '/' };
    assert.equal(labels(up)[0], 'No agent is working');
    assert.equal(labels({ ...up, working: true })[0], 'Working on a task');
    assert.equal(labels({ ...up, working: true, agents: [agent, agent] })[0], '2 agents are working');
    assert.equal(labels(STARTING)[0], 'Masna is starting…');
    assert.equal(labels(DOWN)[0], 'Masna is not running');
    assert.equal(labels({ ...DOWN, state: 'signed-out' })[0], 'Open Masna to sign in');
  });
  it('lists what waits, a few at most, and counts all of it beside the icon', () => {
    const rows = menuRows({ ...up, needs: needs(7) }, { notify: true, login: false });
    assert.equal(rows.filter((r) => r.label.startsWith('Stuck:')).length, 5);
    assert.ok(rows.some((r) => r.label === '2 more…'));
    assert.deepEqual(rows.find((r) => r.label === 'Stuck: task 1')!.click, { do: 'open', path: '/p/web/tasks/1' });
    assert.equal(countLabel({ ...up, needs: needs(7) }), '7');
    assert.equal(countLabel(up), '');
    assert.ok(!labels(up).includes('Needs you'));
  });
  it('offers to stop auto-merging only where there is some', () => {
    assert.ok(!labels(up).some((l) => /merging/i.test(l)));
    assert.ok(labels({ ...up, autoMerge: 'on' }).includes('Stop Auto-Merging'));
    assert.ok(labels({ ...up, autoMerge: 'stopped' }).includes('Resume Auto-Merging…'));
    assert.ok(!labels({ ...up, autoMerge: 'env' }).includes('Resume Auto-Merging…'));
  });
  it('offers a new version only when there is one', () => {
    assert.ok(!labels(up).some((l) => l.startsWith('Get Masna')));
    assert.deepEqual(menuRows(up, { notify: true, login: false, update: '1.2.0' }).find((r) => r.label === 'Get Masna 1.2.0…')!.click, { do: 'update' });
  });
  it('announces each thing once, and nothing that waited before', () => {
    const desk = new NewsDesk();
    assert.deepEqual(desk.next({ ...up, needs: needs(1) }), []);
    assert.deepEqual(desk.next({ ...up, needs: needs(2) }), [{ title: 'web needs you', body: 'Stuck: task 2', path: '/p/web/tasks/2' }]);
    assert.deepEqual(desk.next(DOWN), []);
    assert.deepEqual(desk.next({ ...up, needs: needs(2) }), [], 'a restart is not news');
    assert.deepEqual(desk.next({ ...up, needs: needs(8) }), [{ title: 'Masna needs you', body: '6 things wait for you.' }]);
    desk.next(up);
    assert.equal(desk.next({ ...up, needs: needs(1) }).length, 1, 'stuck again is news again');
  });
});

describe('desktop: new versions', () => {
  it('compares version numbers, not text', () => {
    assert.equal(isNewer('0.10.0', '0.9.9'), true);
    assert.equal(isNewer('v1.0.0', '0.9.9'), true);
    assert.equal(isNewer('0.3.0', '0.3.0'), false);
    assert.equal(isNewer('0.2.9', '0.3.0'), false);
    assert.equal(isNewer('1.0.0-beta', '0.3.0'), false);
    assert.equal(isNewer('soon', '0.3.0'), false);
  });
  const say = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });
  it('takes the newest release only when it has the Mac app, with links to this repo alone', async () => {
    const assets = [{ name: 'other.zip' }, { name: DMG, browser_download_url: 'https://evil.example/x' }];
    const base = 'https://github.com/mahmoud0alabsi/masna/releases';
    assert.deepEqual(await newestRelease(say({ tag_name: 'v0.4.0', assets }), DMG), { version: '0.4.0', download: `${base}/download/v0.4.0/${DMG}`, page: `https://mahmoud0alabsi.github.io/masna/changelog#v0.4.0` });
    assert.equal(await newestRelease(say({ tag_name: 'v0.4.0', assets: [] }), DMG), null);
    assert.equal(await newestRelease(say({ tag_name: 'v0.4.0/../../x', assets }), DMG), null);
    await assert.rejects(newestRelease(say({}, 403), DMG), /403/);
  });
  it('looks for the file of its own system', async () => {
    assert.equal(downloadFor('darwin', 'arm64'), DMG);
    assert.equal(downloadFor('linux', 'x64'), 'Masna-linux-x64.deb');
    assert.equal(downloadFor('win32', 'x64'), EXE);
    assert.equal(downloadFor('win32', 'arm64'), EXE, 'Windows on ARM runs it too');
    const assets = [{ name: DMG }, { name: debFor('x64') }];
    assert.match((await newestRelease(say({ tag_name: 'v0.4.0', assets }), debFor('x64')))!.download, /v0\.4\.0\/Masna-linux-x64\.deb$/);
    assert.equal(await newestRelease(say({ tag_name: 'v0.4.0', assets }), debFor('arm64')), null, 'no ARM build in it');
  });
  it('puts the names the workflow, the .dmg script and the app use in one line', () => {
    const read = (f: string) => fs.readFileSync(path.join(import.meta.dirname, '..', f), 'utf8');
    for (const f of ['desktop/scripts/dmg.ts', 'desktop/scripts/check.ts', '.github/workflows/release.yml']) assert.ok(read(f).includes(DMG), f);
    for (const arch of ['x64', 'arm64']) assert.ok(read('.github/workflows/release.yml').includes(` ${debFor(arch)}`), arch);
    assert.ok(read('.github/workflows/release.yml').includes(` ${EXE}`));
    const id = /APP_ID = '(.+)'/.exec(read('desktop/src/main.ts'))![1];
    assert.ok(read('desktop/scripts/installer.iss').includes(`#define Id "${id}"`), 'the shortcut has the name the app gives itself');
    assert.ok(read('desktop/scripts/build.ts').includes(`appBundleId: '${id}'`));
  });
});

describe('desktop: Start at Login on Linux', { skip: process.platform === 'win32' }, () => {
  const file = () => autostartFile({ XDG_CONFIG_HOME: tmp() });
  it('writes the autostart file and takes it away again', () => {
    const f = file();
    assert.equal(startsAtLogin(f), false);
    setStartAtLogin(f, true, '/opt/Masna/masna-desktop');
    assert.equal(startsAtLogin(f), true);
    assert.match(fs.readFileSync(f, 'utf8'), new RegExp(`^Exec="/opt/Masna/masna-desktop" ${AT_LOGIN}$`, 'm'));
    setStartAtLogin(f, false, '');
    assert.equal(startsAtLogin(f), false);
    setStartAtLogin(f, false, '');
  });
  it('sees that the desktop\'s own settings turned it off', () => {
    for (const line of ['Hidden=true', 'X-GNOME-Autostart-enabled=false']) {
      const f = file();
      setStartAtLogin(f, true, '/x');
      fs.appendFileSync(f, `${line}\n`);
      assert.equal(startsAtLogin(f), false, line);
    }
  });
  it('quotes a path with odd letters, and uses ~/.config without a good XDG_CONFIG_HOME', () => {
    const f = file();
    setStartAtLogin(f, true, '/my $apps/100%/masna');
    assert.ok(fs.readFileSync(f, 'utf8').includes('Exec="/my \\\\$apps/100%%/masna" '));
    assert.ok(autostartFile({}, '/home/me').startsWith('/home/me/.config/autostart/'));
    assert.ok(autostartFile({ XDG_CONFIG_HOME: 'relative' }, '/home/me').startsWith('/home/me/.config/'));
  });
});

describe('desktop: is there a tray on Linux', () => {
  const no = () => Promise.reject(new Error('ENOENT'));
  it('asks the message bus, with either command', async () => {
    assert.equal(await hasTray(async () => '(true,)\n', 'linux'), true);
    assert.equal(await hasTray(async () => '(false,)\n', 'linux'), false);
    assert.equal(await hasTray(no, 'win32'), true, 'Windows always has one');
    assert.equal(await hasTray((cmd) => (cmd === 'gdbus' ? no() : Promise.resolve('method return\n   boolean true\n')), 'linux'), true);
    assert.equal(await hasTray(no, 'linux'), false, 'nobody can say');
  });
  it('waits for a panel that comes up after the login', async () => {
    let looks = 0;
    assert.equal(await trayComesUp(2000, async () => ++looks > 1), true);
    assert.equal(await trayComesUp(0, async () => false), false);
  });
});
