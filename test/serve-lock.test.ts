import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { acquireServeLock, isLive, LOCK_FILE, readServeInfo, STALE_MS, type ServeInfo } from '../src/serve-lock.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'masna-lock-'));
const write = (home: string, over: Partial<ServeInfo>) =>
  fs.writeFileSync(path.join(home, LOCK_FILE), JSON.stringify({ id: 'old', pid: 999_999, machine: 'mac', port: 4600, beat: 1_000_000, ...over }));
/** A clock that moves only when the lock sleeps. */
function fakes(over: { alive?: boolean; onSleep?: (now: number) => void } = {}) {
  let now = 1_000_000;
  return {
    now: () => now,
    sleep: async (ms: number) => {
      now += ms;
      over.onSleep?.(now);
    },
    machine: 'mac',
    pid: 42,
    alive: () => over.alive ?? false,
  };
}

describe('serve lock', () => {
  it('takes a free home, notes the port, and gives it back', async () => {
    const home = path.join(tmp(), 'new');
    const r = await acquireServeLock(home, 4711);
    assert.ok('lock' in r);
    assert.equal(readServeInfo(home)?.port, 4711);
    r.lock.release();
    assert.equal(fs.existsSync(path.join(home, LOCK_FILE)), false);
  });

  it('refuses while a live engine on this machine has it', async () => {
    const home = tmp();
    write(home, { port: 4999 });
    const r = await acquireServeLock(home, 4600, fakes({ alive: true }));
    assert.ok('heldBy' in r);
    assert.equal(r.heldBy.port, 4999);
    assert.equal(readServeInfo(home)?.id, 'old', 'the running engine keeps its file');
  });

  it('takes over at once from a crashed engine, and from the same process id after a container restart', async () => {
    for (const over of [{}, { pid: 42 }]) {
      const home = tmp();
      write(home, over);
      const f = fakes({ alive: over.pid === 42 });
      const r = await acquireServeLock(home, 4600, f);
      assert.ok('lock' in r);
      assert.ok(f.now() < 1_001_000);
      r.lock.release();
    }
  });

  it('waits for an engine in another container: refuses once it is renewed, takes over once it is old', async () => {
    const busy = tmp();
    write(busy, { machine: 'container' });
    const refused = await acquireServeLock(busy, 4600, fakes({ onSleep: (now) => write(busy, { machine: 'container', beat: now }) }));
    assert.ok('heldBy' in refused);

    const left = tmp();
    write(left, { machine: 'container' });
    const f = fakes();
    const taken = await acquireServeLock(left, 4600, f);
    assert.ok('lock' in taken);
    assert.ok(f.now() - 1_000_000 > STALE_MS);
    taken.lock.release();
  });

  it('gives the home to one of two that start together', async () => {
    const home = tmp();
    const both = await Promise.all([acquireServeLock(home, 1, { pid: 1, alive: () => true }), acquireServeLock(home, 2, { pid: 2, alive: () => true })]);
    assert.equal(both.filter((r) => 'lock' in r).length, 1);
    for (const r of both) if ('lock' in r) r.lock.release();
  });

  it('a broken file is nobody\'s', () => {
    const home = tmp();
    fs.writeFileSync(path.join(home, LOCK_FILE), '{');
    assert.equal(readServeInfo(home), null);
    assert.equal(isLive({ id: 'x', pid: 1, machine: 'other', port: 1, beat: Date.now() - STALE_MS - 1000 }), false);
  });
});

describe('masna serve twice on one home', () => {
  const started: ChildProcess[] = [];
  after(() => started.forEach((c) => c.kill('SIGKILL')));
  const serve = (home: string, port: number) => {
    const env = { ...process.env, MASNA_HOME: home, MASNA_DEPLOYMENT: 'individual', MASNA_NO_UPDATE_CHECK: '1' };
    delete (env as Record<string, unknown>).MASNA_DATABASE_URL;
    const c = spawn(process.execPath, ['src/cli.ts', 'serve', '--port', String(port)], { cwd: path.join(import.meta.dirname, '..'), env });
    started.push(c);
    let output = '';
    c.stdout.on('data', (d) => (output += d));
    c.stderr.on('data', (d) => (output += d));
    return { c, output: () => output, exit: new Promise<number | null>((r) => c.once('exit', r)) };
  };

  it('the second says where the first one is, and the home is free again after a stop', async () => {
    const home = tmp();
    const first = serve(home, 47811);
    for (let i = 0; i < 100 && !first.output().includes('47811'); i++) await new Promise((r) => setTimeout(r, 100));
    const second = serve(home, 47812);
    assert.equal(await second.exit, 1);
    assert.match(second.output(), /already running/);
    assert.match(second.output(), /47811/);
    first.c.kill('SIGTERM');
    const code = await first.exit;
    if (process.platform === 'win32') return; // no signals there: the desktop app asks it with a message
    assert.equal(code, 0);
    assert.equal(readServeInfo(home), null);
  });
});
