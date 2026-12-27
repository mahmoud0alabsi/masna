// The desktop app installing a new version of itself (desktop/src/self-update.ts).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { menuRows } from '../desktop/src/menu-bar.ts';
import { download, installDeb, LINUX_WAITER, MAC_WAITER, oldApp, rollBackMac, stageMac, swapMac, updateWay, type Run } from '../desktop/src/self-update.ts';
import { STARTING } from '../desktop/src/status.ts';
import { newestRelease } from '../desktop/src/updates.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'masna-update-'));
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const answer = (body: string, status = 200) => async () => new Response(body, { status });
const posix = { skip: process.platform === 'win32' };

describe('desktop update: what GitHub says', () => {
  const release = (digest?: string) => async () => Response.json({ tag_name: 'v0.6.0', assets: [{ name: 'a.dmg', digest }] });
  it('takes the file\'s SHA-256, and only a well formed one', async () => {
    assert.equal((await newestRelease(release(`sha256:${sha('x')}`), 'a.dmg'))!.sha256, sha('x'));
    for (const bad of [undefined, 'sha1:abc', `sha256:${sha('x')}0`, 'sha256:nope']) assert.equal((await newestRelease(release(bad), 'a.dmg'))!.sha256, undefined);
  });
  it('offers one click only once the file is ready', () => {
    const label = (ready: boolean) => menuRows(STARTING, { notify: true, login: false, update: '0.6.0', ready }).find((r) => r.click?.do === 'update')!.label;
    assert.equal(label(false), 'Get Masna 0.6.0…');
    assert.equal(label(true), 'Restart to Update to 0.6.0');
  });
});

describe('desktop update: which copy can replace itself', () => {
  const yes = () => true;
  const mac = (execPath: string, canWrite: (d: string) => boolean = yes) => updateWay({ platform: 'darwin', execPath, packaged: true, canWrite });
  it('a Mac app the person may write to', () => {
    assert.deepEqual(mac('/Applications/Masna.app/Contents/MacOS/Masna'), { kind: 'mac', app: '/Applications/Masna.app' });
    assert.equal(mac('/Volumes/Masna/Masna.app/Contents/MacOS/Masna'), null, 'run from the .dmg');
    assert.equal(mac('/private/var/folders/x/AppTranslocation/y/d/Masna.app/Contents/MacOS/Masna'), null, 'still where it was downloaded');
    assert.equal(mac('/Applications/Masna.app/Contents/MacOS/Masna', () => false), null);
    assert.equal(updateWay({ platform: 'darwin', execPath: '/Applications/Masna.app/Contents/MacOS/Masna', packaged: false, canWrite: yes }), null);
  });
  it('an installed Windows app and the .deb\'s own', () => {
    assert.deepEqual(updateWay({ platform: 'win32', execPath: 'C:\\x\\Masna.exe', packaged: true, exists: (p) => p === 'C:\\x\\unins000.exe' }), { kind: 'windows' });
    assert.equal(updateWay({ platform: 'win32', execPath: 'C:\\x\\Masna.exe', packaged: true, exists: () => false }), null);
    assert.deepEqual(updateWay({ platform: 'linux', execPath: '/opt/Masna/masna-desktop', packaged: true, exists: yes }), { kind: 'linux' });
    assert.equal(updateWay({ platform: 'linux', execPath: '/home/me/Masna/masna-desktop', packaged: true, exists: yes }), null);
  });
});

describe('desktop update: the download', () => {
  const url = 'https://github.com/o/r/releases/download/v0.6.0/Masna.dmg';
  it('keeps a file that matches, and does not fetch it twice', async () => {
    const dir = path.join(tmp(), 'updates');
    const file = await download(answer('new masna'), { download: url, sha256: sha('new masna') }, dir);
    assert.equal(fs.readFileSync(file, 'utf8'), 'new masna');
    const again = await download(async () => assert.fail('fetched again'), { download: url, sha256: sha('new masna') }, dir);
    assert.equal(again, file);
  });
  it('throws away one that does not match, and says when GitHub refuses', async () => {
    const dir = path.join(tmp(), 'updates');
    await assert.rejects(download(answer('tampered'), { download: url, sha256: sha('new masna') }, dir), /does not match/);
    assert.deepEqual(fs.readdirSync(dir), []);
    await assert.rejects(download(answer('', 404), { download: url, sha256: sha('x') }, dir), /404/);
  });
});

/** A folder standing in for an app: its one file says which version it is. */
function fakeApp(dir: string, name: string, version: string): string {
  const app = path.join(dir, name);
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'version'), version);
  return app;
}
const version = (app: string) => fs.readFileSync(path.join(app, 'version'), 'utf8');

describe('desktop update: swapping the Mac app', () => {
  it('puts the new one in place, keeps the old one, and can put it back', () => {
    const dir = tmp();
    const app = fakeApp(dir, 'Masna.app', '1');
    swapMac(app, fakeApp(dir, '.Masna-new.app', '2'));
    assert.equal(version(app), '2');
    assert.equal(version(oldApp(app)), '1');
    assert.equal(rollBackMac(oldApp(app)), app);
    assert.equal(version(app), '1');
    assert.ok(!fs.existsSync(oldApp(app)));
    assert.equal(rollBackMac(app), null, 'only the old copy rolls back');
  });
  it('leaves the app where it was when the new one is missing', () => {
    const app = fakeApp(tmp(), 'Masna.app', '1');
    assert.throws(() => swapMac(app, path.join(path.dirname(app), '.Masna-new.app')));
    assert.equal(version(app), '1');
  });
  const tools = (at: { id?: string; v?: string }): { run: Run; did: string[] } => {
    const did: string[] = [];
    const run: Run = async (cmd, args) => {
      did.push(`${path.basename(cmd)} ${args[0]}`);
      if (cmd.endsWith('ditto')) fs.mkdirSync(args[1], { recursive: true });
      if (args[1] === 'CFBundleIdentifier') return at.id ?? 'io.github.mahmoud0alabsi.masna';
      if (args[1] === 'CFBundleShortVersionString') return at.v ?? '0.6.0';
      return '';
    };
    return { run, did };
  };
  it('unpacks the .dmg next to the app, and takes only the version it expected', async () => {
    const app = fakeApp(tmp(), 'Masna.app', '1');
    const ok = tools({});
    const staged = await stageMac({ dmg: 'x.dmg', app, version: '0.6.0', mount: '/tmp/m', run: ok.run });
    assert.equal(staged, path.join(path.dirname(app), '.Masna-new.app'));
    assert.deepEqual(ok.did.slice(0, 4), ['hdiutil attach', `ditto ${path.join('/tmp/m', 'Masna.app')}`, 'hdiutil detach', 'codesign --verify']);
    await assert.rejects(stageMac({ dmg: 'x.dmg', app, version: '0.6.0', mount: '/tmp/m', run: tools({ v: '0.5.0' }).run }), /not Masna 0\.6\.0/);
    assert.ok(!fs.existsSync(staged));
  });
});

describe('desktop update: waiting for the old app to end', posix, () => {
  /** Runs a waiter after a process that ends shortly, with `open` standing in for macOS's. */
  async function wait(script: string, args: string[], env: Record<string, string> = {}): Promise<void> {
    const old = spawn('/bin/sh', ['-c', 'sleep 0.5']);
    const w = spawn('/bin/sh', ['-c', script, 'x', String(old.pid), ...args], { env: { ...process.env, ...env }, stdio: 'ignore' });
    await new Promise((r) => w.once('exit', r));
  }
  function opener(dir: string, starts: boolean, marker: string): { env: Record<string, string>; log: () => string[] } {
    const log = path.join(dir, 'log');
    const file = path.join(dir, 'open');
    fs.writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n${starts ? `touch '${marker}'` : ''}\n`, { mode: 0o755 });
    const ps = path.join(dir, 'ps');
    fs.writeFileSync(ps, '#!/bin/sh\n', { mode: 0o755 }); // nothing runs
    return { env: { MASNA_OPEN: file, MASNA_PS: ps, MASNA_START_SECONDS: '1' }, log: () => fs.readFileSync(log, 'utf8').trim().split('\n') };
  }
  it('opens the new app, and stops there when it says it started', async () => {
    const dir = tmp();
    const marker = path.join(dir, 'started');
    const app = path.join(dir, 'Masna.app');
    const o = opener(dir, true, marker);
    await wait(MAC_WAITER, [app, marker, fakeApp(dir, '.Masna-old.app', '1')], o.env);
    assert.deepEqual(o.log(), [`-n ${app}`]);
  });
  it('opens the old copy to roll back when the new one does not start', async () => {
    const dir = tmp();
    const app = path.join(dir, 'Masna.app');
    const old = fakeApp(dir, '.Masna-old.app', '1');
    const o = opener(dir, false, '');
    await wait(MAC_WAITER, [app, path.join(dir, 'started'), old], o.env);
    assert.deepEqual(o.log(), [`-n ${app}`, `-n ${old} --args --roll-back`]);
  });
  it('waits as long as the new app runs, and rolls back when it then ends unstarted', async () => {
    const dir = path.join(tmp(), 'Apps (old)+');
    const app = path.join(dir, 'Masna.app');
    const old = fakeApp(dir, '.Masna-old.app', '1');
    const o = opener(dir, false, '');
    // "runs" for the first two looks: an error box the person has not closed yet
    fs.writeFileSync(o.env.MASNA_PS!, `#!/bin/sh\necho x >> '${dir}/looks'\n[ $(wc -l < '${dir}/looks') -le 2 ] && echo '${app}/Contents/MacOS/Masna'\n`);
    await wait(MAC_WAITER, [app, path.join(dir, 'started'), old], o.env);
    assert.equal(fs.readFileSync(path.join(dir, 'looks'), 'utf8').trim().split('\n').length, 3);
    assert.equal(o.log().at(-1), `-n ${old} --args --roll-back`);
  });
  it('starts the program again on Linux', async () => {
    const dir = tmp();
    const program = path.join(dir, 'program');
    fs.writeFileSync(program, `#!/bin/sh\ntouch '${dir}/ran'\n`, { mode: 0o755 });
    await wait(LINUX_WAITER, [program]);
    assert.ok(fs.existsSync(path.join(dir, 'ran')));
  });
});

describe('desktop update: the .deb', () => {
  it('asks for the password through pkexec, and takes a closed box as no', async () => {
    const calls: string[][] = [];
    assert.equal(await installDeb('/x/a.deb', async (c, a) => (calls.push([c, ...a]), '')), true);
    assert.deepEqual(calls, [['/usr/bin/pkexec', '/usr/bin/apt-get', 'install', '-y', '/x/a.deb']]);
    const fails = (code: number): Run => async () => { throw Object.assign(new Error('no'), { code }); };
    assert.equal(await installDeb('/x/a.deb', fails(126)), false);
    await assert.rejects(installDeb('/x/a.deb', fails(100)), /no/);
  });
});
