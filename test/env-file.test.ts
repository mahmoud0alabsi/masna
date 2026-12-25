import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { loadEnvFile } from '../src/env-file.ts';

describe('the factory .env file', () => {
  it('fills in what is not set, never overrides the shell, and keeps the file private', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    assert.deepEqual(loadEnvFile(home, {}).loaded, []);
    fs.writeFileSync(path.join(home, '.env'), '# keys\nLINEAR_API_KEY=lin_123\nCLAUDE_CODE_OAUTH_TOKEN="sk-ant-x"\nGITHUB_TOKEN=from-file\n', { mode: 0o644 });
    const env: Record<string, string | undefined> = { GITHUB_TOKEN: 'from-shell' };
    const r = loadEnvFile(home, env);
    assert.deepEqual(r.loaded.sort(), ['CLAUDE_CODE_OAUTH_TOKEN', 'LINEAR_API_KEY']);
    assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, 'sk-ant-x');
    assert.equal(env.GITHUB_TOKEN, 'from-shell');
    // Windows has no such bits, so there is nothing to say there on every start.
    if (process.platform === 'win32') return assert.equal(r.warning, undefined);
    assert.match(r.warning!, /private/);
    assert.equal(fs.statSync(path.join(home, '.env')).mode & 0o777, 0o600);
  });
});
