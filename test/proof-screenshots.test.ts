import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { SandboxRun } from '../src/agents/runner.ts';
import { copyTree, takeScreenshots, uiTouched } from '../src/proof/screenshots.ts';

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
      return {};
    });
    const r = await takeScreenshots({ sandbox: f.sandbox, ...dirs(), settings, installCommand: 'npm ci', pages: ['/'] });
    assert.ok('shots' in r);
    assert.deepEqual(r.shots.map((s) => `${s.side} ${s.page} ${s.width}`).sort(), ['after / 1280', 'after / 390', 'before / 1280', 'before / 390']);
    assert.equal(f.calls[0].image, 'shots:1');
    assert.ok(f.calls[0].command.join(' ').includes('npm ci'));
    assert.deepEqual(Object.keys(f.calls[0].env).sort(), ['CAPTURE_PAGES', 'CAPTURE_PORT', 'CAPTURE_READY_PATH']);
  });

  it('a timeout gives an error, not a crash', async () => {
    const f = fakeSandbox(() => ({ timedOut: true }));
    const r = await takeScreenshots({ sandbox: f.sandbox, ...dirs(), settings, pages: ['/'] });
    assert.ok('error' in r);
    assert.match(r.error, /timed out/);
  });

  it('both sides share one time limit', async () => {
    const f = fakeSandbox(async (out) => {
      await new Promise((res) => setTimeout(res, 300));
      fs.writeFileSync(path.join(out, 'home-390.png'), 'png');
      return {};
    });
    await takeScreenshots({ sandbox: f.sandbox, ...dirs(), settings, pages: ['/'] });
    assert.equal(f.calls.length, 2);
    assert.ok(f.calls[1].timeoutMs <= 1000 - 300, `second side got ${f.calls[1].timeoutMs} ms`);
  });

  it('keeps at most 12 images and drops ones over 2 MB', async () => {
    const pages = ['/a', '/b', '/c', '/d', '/e', '/f'];
    const f = fakeSandbox((out) => {
      for (const p of pages) for (const w of [390, 1280]) fs.writeFileSync(path.join(out, `${p.slice(1)}-${w}.png`), 'png');
      fs.writeFileSync(path.join(out, 'a-390.png'), Buffer.alloc(2 * 1024 * 1024 + 1));
      return {};
    });
    const r = await takeScreenshots({ sandbox: f.sandbox, ...dirs(), settings, pages });
    assert.ok('shots' in r);
    assert.ok(r.shots.length <= 12);
    assert.ok(!r.shots.some((s) => s.page === '/a' && s.width === 390));
  });

  it('copies the working tree keeping relative symlinks relative (node_modules/.bin)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-copy-'));
    const src = path.join(tmp, 'src');
    fs.mkdirSync(path.join(src, 'node_modules', '.bin'), { recursive: true });
    fs.writeFileSync(path.join(src, 'node_modules', 'tool.js'), 'x');
    fs.symlinkSync('../tool.js', path.join(src, 'node_modules', '.bin', 'tool'));
    copyTree(src, path.join(tmp, 'dst'));
    assert.equal(fs.readlinkSync(path.join(tmp, 'dst', 'node_modules', '.bin', 'tool')), '../tool.js');
  });
});
