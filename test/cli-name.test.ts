import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

describe('the masna command', () => {
  it('is installed as masna', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.deepEqual(pkg.bin, { masna: './bin/masna' });
    assert.equal(pkg.scripts.masna, 'node src/cli.ts');
    assert.ok(fs.statSync(new URL('../bin/masna', import.meta.url)).mode & 0o100, 'bin/masna is executable');
  });

  it('prints help that names masna', () => {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/cli.ts', '--help'], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^masna — /);
    assert.match(r.stdout, /masna serve/);
    assert.doesNotMatch(r.stdout, /\bfactory (serve|doctor|init)\b/);
  });

  it('the shell wrapper runs the same CLI', { skip: process.platform === 'win32' }, () => {
    assert.match(execFileSync(`${root}bin/masna`, ['--help'], { encoding: 'utf8' }), /^masna — /);
  });
});
