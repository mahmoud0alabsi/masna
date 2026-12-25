import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// In a colour terminal the test runner sets FORCE_COLOR, which the CLI would inherit.
const plainEnv = { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined };

describe('the masna command', () => {
  it('is installed as masna', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.deepEqual(pkg.bin, { masna: './bin/masna' });
    assert.equal(pkg.scripts.masna, 'node src/cli.ts');
    if (process.platform !== 'win32') assert.ok(fs.statSync(new URL('../bin/masna', import.meta.url)).mode & 0o100, 'bin/masna is executable');
  });

  it('prints help that names masna', () => {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/cli.ts', '--help'], { cwd: root, encoding: 'utf8', env: plainEnv });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^masna — /);
    assert.match(r.stdout, /^  serve +Start the dashboard/m);
    assert.doesNotMatch(r.stdout, /\x1b\[/, 'no colour when piped');
    assert.doesNotMatch(r.stdout, /\bfactory (serve|doctor|init)\b/);
  });

  it('the shell wrapper runs the same CLI', { skip: process.platform === 'win32' }, () => {
    assert.match(execFileSync(`${root}bin/masna`, ['--help'], { encoding: 'utf8', env: plainEnv }), /^masna — /);
  });

  it('the shell wrapper still finds the CLI when run through npm link style symlinks', { skip: process.platform === 'win32' }, () => {
    // npm link / npm i -g: <prefix>/bin/masna -> ../lib/node_modules/@masna-dev/cli/bin/masna, and
    // <prefix>/lib/node_modules/@masna-dev/cli -> the repo. The wrapper must resolve src/cli.ts from the
    // real file, not from <prefix>/bin (that gave "Cannot find module <prefix>/src/cli.ts").
    const prefix = fs.mkdtempSync(path.join(os.tmpdir(), 'masna-link-'));
    try {
      fs.mkdirSync(path.join(prefix, 'bin'));
      fs.mkdirSync(path.join(prefix, 'lib', 'node_modules', '@masna-dev'), { recursive: true });
      fs.symlinkSync(root, path.join(prefix, 'lib', 'node_modules', '@masna-dev/cli'), 'dir');
      fs.symlinkSync('../lib/node_modules/@masna-dev/cli/bin/masna', path.join(prefix, 'bin', 'masna'));
      const out = execFileSync(path.join(prefix, 'bin', 'masna'), ['--help'], { cwd: os.tmpdir(), encoding: 'utf8', env: plainEnv });
      assert.match(out, /^masna — /);
    } finally {
      fs.rmSync(prefix, { recursive: true, force: true });
    }
  });
});
