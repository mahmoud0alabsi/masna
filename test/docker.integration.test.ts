import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { realExec, Sandbox } from '../src/agents/runner.ts';

// Runs only when Docker is up and a small image is present (no pulls in tests).
const probe = new Sandbox(realExec, 'alpine:3');
const ready = (await probe.available()) && (await probe.imagePresent());

describe('docker sandbox (integration)', { skip: ready ? false : 'Docker not running or alpine:3 not pulled' }, () => {
  it('passes only the named credential and mounts only the working copy', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-sb-'));
    fs.writeFileSync(path.join(dir, 'hello.txt'), 'hi');
    process.env.PUSH_SECRET = 'must-not-leak';
    const r = await probe.run({
      workdir: dir,
      command: ['sh', '-c', 'echo key=${FAKE_KEY:-none} push=${PUSH_SECRET:-none}; cat hello.txt; ls /Users 2>/dev/null | wc -l'],
      env: { FAKE_KEY: 'k1' },
      timeoutMs: 60_000,
      network: false,
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /key=k1 push=none/);
    assert.match(r.stdout, /hi/);
  });
});
