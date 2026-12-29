import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hasSession, pruneSession, sessionSandbox } from '../src/agents/sessions.ts';

const ID = '11111111-2222-4333-8444-555555555555';
const folder = (files: string[]) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-session-'));
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), 'x');
  }
  return dir;
};
const left = (dir: string) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll(path.sep, '/')).sort();

describe('agent sessions', () => {
  it('keeps the conversation and takes out what a run left beside it', () => {
    const claude = folder([`-work/${ID}.jsonl`, `-work/${ID}/tool-results/a.txt`, '-work/memory/MEMORY.md', '-work/settings.json', 'loose']);
    fs.symlinkSync('/etc/hosts', path.join(claude, '-work', 'link.jsonl'));
    pruneSession('claude-code', claude);
    assert.deepEqual(left(claude), [`-work/${ID}.jsonl`, `-work/${ID}/tool-results/a.txt`]);
    assert.ok(hasSession('claude-code', claude, ID) && !hasSession('claude-code', claude, 'other'));

    const codex = folder([`2026/12/28/rollout-x-${ID}.jsonl`, '2026/config.toml']);
    pruneSession('codex', codex);
    assert.deepEqual(left(codex), [`2026/12/28/rollout-x-${ID}.jsonl`]);
    assert.ok(hasSession('codex', codex, ID));

    const opencode = folder(['opencode.db', 'opencode.db-wal', 'log/opencode.log', 'bin/rg', 'auth.json']);
    pruneSession('opencode', opencode);
    assert.deepEqual(left(opencode), ['opencode.db', 'opencode.db-wal']);
    assert.ok(hasSession('opencode', opencode, 'ses_x') && !hasSession('opencode', opencode, ''));
  });

  it('gives each agent an empty config folder holding only its session', () => {
    const s = { dir: path.join(folder([]), 'plan'), id: ID, resume: false, prior: {} };
    assert.deepEqual(sessionSandbox('codex', s), { env: { CODEX_HOME: '/masna/agent' }, tmpfs: ['/masna/agent'], mounts: [{ host: s.dir, container: '/masna/agent/sessions', readOnly: false }] });
    assert.deepEqual([sessionSandbox('claude-code', s).mounts[0].container, sessionSandbox('opencode', s).env], ['/masna/agent/projects', { XDG_DATA_HOME: '/masna/agent' }]);
    assert.deepEqual(sessionSandbox('codex', undefined), { env: {}, tmpfs: [], mounts: [] });
  });
});
