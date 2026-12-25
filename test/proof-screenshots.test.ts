import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { SandboxRun } from '../src/agents/runner.ts';
import { copyTree, takeScreenshots, uiTouched, visualFindings } from '../src/proof/screenshots.ts';

const settings = { uiPaths: ['src/app/**'], startCommand: 'npm run dev', port: 3000, readyPath: '/', image: 'shots:1', timeoutSeconds: 1 };

function fakeSandbox(write: (out: string, o: SandboxRun) => Promise<{ timedOut?: boolean; code?: number }> | { timedOut?: boolean; code?: number }) {
  const calls: SandboxRun[] = [];
  return {
    calls,
    sandbox: {
      available: async () => true,
      run: async (o: SandboxRun) => {
        calls.push(o);
        const out = o.mounts!.find((m) => m.container === '/factory/out')!.host;
        const r = await write(out, o);
        return { code: r.code ?? 0, stdout: 'app log', stderr: '', timedOut: r.timedOut ?? false };
      },
    },
  };
}

type Raw = { slug: string; width: number; start?: unknown[]; problems?: unknown[]; error?: string };
const report = (out: string, views: Raw[]) => fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ views: views.map((v) => ({ start: [], problems: [], ...v })) }));
const both = (slug: string, more: Partial<Raw> = {}): Raw[] => [390, 1280].map((width) => ({ slug, width, ...more }));
const sideOf = (out: string) => path.basename(out);
const cancel = { key: 'cut-off|Cancel', kind: 'cut-off', what: 'button "Cancel"', box: 'the window', over: 64 };

const dirs = () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-shots-'));
  return { before: path.join(tmp, 'before'), after: path.join(tmp, 'after'), out: path.join(tmp, 'out') };
};

describe('proof: screenshots', () => {
  it('knows when a change touches the UI', () => {
    assert.ok(uiTouched(['src/app/a.tsx'], ['src/app/**']));
    assert.ok(!uiTouched(['README.md'], ['src/app/**']));
  });

  it('shoots both sides at phone and desktop width, without secrets', async () => {
    const f = fakeSandbox((out) => {
      for (const n of ['home-390.png', 'home-1280.png']) fs.writeFileSync(path.join(out, n), 'png');
      report(out, both('home'));
      return {};
    });
    const r = await takeScreenshots({ sandbox: f.sandbox, ...dirs(), settings, installCommand: 'npm ci', views: [{ path: '/', steps: [] }] });
    assert.ok('shots' in r);
    assert.deepEqual(r.shots.map((s) => `${s.side} ${s.page} ${s.width}`).sort(), ['after / 1280', 'after / 390', 'before / 1280', 'before / 390']);
    assert.equal(f.calls[0].image, 'shots:1');
    assert.ok(f.calls[0].command.join(' ').includes('npm ci'));
    assert.deepEqual(Object.keys(f.calls[0].env).sort(), ['CAPTURE_PORT', 'CAPTURE_READY_PATH', 'CAPTURE_VIEWS']);
  });

  it('mounts only folders under the task, so Docker can see them when Masna itself runs in a container', async () => {
    const d = dirs();
    const f = fakeSandbox((out) => {
      report(out, both('home'));
      return {};
    });
    await takeScreenshots({ sandbox: f.sandbox, ...d, settings, views: [{ path: '/', steps: [] }] });
    for (const m of f.calls[0].mounts!) assert.ok(m.host.startsWith(d.out + path.sep), m.host);
    const capture = f.calls[0].mounts!.find((m) => m.container === '/factory/capture.mjs')!;
    assert.ok(fs.readFileSync(capture.host, 'utf8').length > 0);
  });

  it('a timeout gives an error, not a crash', async () => {
    const f = fakeSandbox(() => ({ timedOut: true }));
    const r = await takeScreenshots({ sandbox: f.sandbox, ...dirs(), settings, views: [{ path: '/', steps: [] }] });
    assert.ok('error' in r);
    assert.match(r.error, /timed out/);
  });

  it('both sides share one time limit', async () => {
    const f = fakeSandbox(async (out) => {
      await new Promise((res) => setTimeout(res, 300));
      report(out, both('home'));
      return {};
    });
    await takeScreenshots({ sandbox: f.sandbox, ...dirs(), settings, views: [{ path: '/', steps: [] }] });
    assert.equal(f.calls.length, 2);
    assert.ok(f.calls[1].timeoutMs <= 1000 - 300, `second side got ${f.calls[1].timeoutMs} ms`);
  });

  it('keeps at most 12 images and drops ones over 2 MB', async () => {
    const pages = ['/a', '/b', '/c', '/d', '/e', '/f'];
    const f = fakeSandbox((out) => {
      for (const p of pages) for (const w of [390, 1280]) fs.writeFileSync(path.join(out, `${p.slice(1)}-${w}.png`), 'png');
      fs.writeFileSync(path.join(out, 'a-390.png'), Buffer.alloc(2 * 1024 * 1024 + 1));
      report(out, pages.flatMap((p) => both(p.slice(1))));
      return {};
    });
    const r = await takeScreenshots({ sandbox: f.sandbox, ...dirs(), settings, views: pages.map((p) => ({ path: p, steps: [] })) });
    assert.ok('shots' in r);
    assert.ok(r.shots.length <= 12);
    assert.ok(!r.shots.some((s) => s.page === '/a' && s.width === 390));
  });

  const edit = { path: '/goals', steps: [{ click: 'Edit' }] };
  const check = (before: Raw[], after: Raw[], views: Parameters<typeof takeScreenshots>[0]['views'] = [edit]) => {
    const f = fakeSandbox((out) => (report(out, sideOf(out) === 'before' ? before : after), {}));
    return takeScreenshots({ sandbox: f.sandbox, ...dirs(), settings, views });
  };

  it('reports only problems the change brought, once for both widths', async () => {
    const r = await check(both('goals'), both('goals', { problems: [cancel] }));
    assert.ok('problems' in r);
    assert.deepEqual(r.problems.map((p) => [p.view, p.widths, p.over]), [['/goals → Edit', [390, 1280], 64]]);
    const old = await check(both('goals', { start: [cancel] }), both('goals', { problems: [{ ...cancel, over: 70 }] }));
    assert.deepEqual('problems' in old && old.problems, [], 'it was there before');
  });

  it('one finding per view, blocking in Standard, with what to fix', () => {
    const p = { view: '/goals → Edit', widths: [390], kind: 'cut-off' as const, what: 'button "Cancel"', box: 'the window', over: 64 };
    const [f, ...rest] = visualFindings([p, { ...p, kind: 'sticks-out', what: 'input "Deadline"', box: 'section.panel' }]);
    assert.equal(rest.length, 0);
    assert.deepEqual([f.severity, f.priority], ['blocking', 4]);
    assert.match(f.message, /on \/goals → Edit, button "Cancel" is cut off by the window \(64px hidden\), at 390px wide; input "Deadline" sticks out of section\.panel by 64px/);
  });

  it('a screen that cannot be opened is a note, and an error when none can', async () => {
    const broken = both('goals', { error: 'there is nothing called "Edit" to click' });
    const some = await check([...broken, ...both('home')], [...broken, ...both('home')], [edit, { path: '/', steps: [] }]);
    assert.ok('notes' in some);
    assert.deepEqual([some.notes, some.checked, some.problems], [['/goals → Edit could not be opened: there is nothing called "Edit" to click'], 1, []]);
    const none = await check(broken, broken);
    assert.match('error' in none ? none.error : '', /nothing called "Edit"/);
    const fresh = await check(broken, both('goals'));
    assert.deepEqual('notes' in fresh && fresh.notes, [], 'a button the change adds is missing before it');
  });

  it('does not trust the report: the app under test could have written it', async () => {
    const r = await check(both('goals'), both('goals', { problems: [null, 'x', { kind: 'other', over: 1 }, { ...cancel, what: 'button "<img src=x>\n`| Cancel"' }] }));
    assert.ok('problems' in r);
    assert.deepEqual(r.problems.map((p) => p.what), ['button "img src=x Cancel"']);
    const f = fakeSandbox(() => ({}));
    const none = await takeScreenshots({ sandbox: f.sandbox, ...dirs(), settings, views: [edit] });
    assert.match('error' in none ? none.error : '', /wrote no measurements/);
  });

  it('two views of one page get their own pictures, and the ones with problems are kept first', async () => {
    const views = ['Add', 'Edit', 'Delete', 'Share'].map((n) => ({ path: '/goals', steps: [{ click: n }] }));
    const names = ['goals', 'goals-view2', 'goals-view3', 'goals-view4'];
    const f = fakeSandbox((out) => {
      for (const n of names) for (const w of [390, 1280]) fs.writeFileSync(path.join(out, `${n}-${w}.png`), 'png');
      report(out, names.flatMap((n) => both(n, n === 'goals-view4' && sideOf(out) === 'after' ? { problems: [cancel] } : {})));
      return {};
    });
    const r = await takeScreenshots({ sandbox: f.sandbox, ...dirs(), settings, views });
    assert.ok('shots' in r);
    assert.equal(r.checked, 4);
    assert.deepEqual([...new Set(r.shots.map((s) => s.page))].sort(), ['/goals → Add', '/goals → Edit', '/goals → Share']);
  });

  it('copies the working tree keeping relative symlinks relative (node_modules/.bin)', { skip: process.platform === 'win32' }, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-copy-'));
    const src = path.join(tmp, 'src');
    fs.mkdirSync(path.join(src, 'node_modules', '.bin'), { recursive: true });
    fs.writeFileSync(path.join(src, 'node_modules', 'tool.js'), 'x');
    fs.symlinkSync('../tool.js', path.join(src, 'node_modules', '.bin', 'tool'));
    await copyTree(src, path.join(tmp, 'dst'), { run: () => assert.fail('no container needed') });
    assert.equal(fs.readlinkSync(path.join(tmp, 'dst', 'node_modules', '.bin', 'tool')), '../tool.js');
  });

  it('has a container copy it on Windows, which cannot read a container\'s links', async () => {
    const to = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sf-copy-')), 'dst');
    const ran: SandboxRun[] = [];
    const answer = { code: 0, stdout: '', stderr: '', timedOut: false };
    await copyTree('/task/repo', to, { run: async (o) => (ran.push(o), answer) }, 'win32');
    assert.deepEqual([ran[0].workdir, ran[0].readOnlyWorkdir, ran[0].network, ran[0].mounts], ['/task/repo', true, false, [{ host: to, container: '/copy', readOnly: false }]]);
    assert.ok(fs.existsSync(to));
    await assert.rejects(copyTree('/task/repo', to, { run: async () => ({ ...answer, code: 1, stderr: 'no space' }) }, 'win32'), /no space/);
  });
});
