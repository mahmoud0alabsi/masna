import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { READ_FILES_SERVER } from '../src/agents/read-files.ts';
import { realExec } from '../src/agents/runner.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'masna-read-'));
fs.mkdirSync(path.join(root, 'src'));
fs.writeFileSync(path.join(root, 'src/a.ts'), 'one\ntwo\nthree\n');
fs.symlinkSync('/etc', path.join(root, 'out'));

async function call(...calls: [string, object][]): Promise<any[]> {
  const requests = [{ method: 'initialize', params: {} }, { method: 'tools/list' }, ...calls.map(([name, args]) => ({ method: 'tools/call', params: { name, arguments: args } }))];
  const input = requests.map((r, i) => JSON.stringify({ jsonrpc: '2.0', id: i, ...r })).join('\n') + '\n';
  const r = await realExec(process.execPath, ['-e', READ_FILES_SERVER, root], { input, timeoutMs: 20_000 });
  return r.stdout.trim().split('\n').map((l) => JSON.parse(l).result);
}
const text = (r: any) => r.content[0].text as string;
// The reader runs in a Linux container; run here on Windows, it lists paths with backslashes.
const slashed = (r: any) => text(r).replaceAll(path.sep, '/');

describe('the file reader given to a Codex reviewer', () => {
  it('lists, reads and searches the working copy, and nothing else', async () => {
    const [, tools, list, part, found, up, link] = await call(
      ['list_files', {}], ['read_file', { path: 'src/a.ts', from: 2, lines: 1 }], ['search', { pattern: 'thr..' }],
      ['read_file', { path: '../etc/passwd' }], ['read_file', { path: 'out/hosts' }],
    );
    assert.deepEqual(tools.tools.map((t: any) => t.name), ['list_files', 'read_file', 'search']);
    assert.match(slashed(list), /src\/a\.ts/);
    assert.equal(text(part), '2: two');
    assert.match(slashed(found), /src\/a\.ts:3: three/);
    assert.ok(up.isError && link.isError, 'no way out of the working copy');
  });
});
