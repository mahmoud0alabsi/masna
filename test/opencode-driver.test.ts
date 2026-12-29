// The notes driver as it runs in a container, against a stand-in `opencode` on the PATH.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { OPENCODE_DONE, OPENCODE_NOTES_DRIVER } from '../src/agents/opencode-driver.ts';

/** `serve` answers the three calls the driver makes; `run` prints a line, then waits until the server says how it ends. */
const FAKE = `#!/usr/bin/env node
const http = require('node:http');
const args = process.argv.slice(2);
if (args[0] === 'serve') {
  let held = null;
  const inbox = [];
  // How a run ends, kept when it is asked for before the run has said it is waiting.
  let due = '';
  const end = (how) => (held ? (held.end(how), (held = null)) : (due = how));
  http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const json = (o) => res.end(JSON.stringify(o));
      if (req.url === '/run') return void ((held = res), due && (end(due), (due = '')));
      require('node:fs').appendFileSync(process.env.ASKED, req.method + ' ' + req.url.replace(/.*session.ses_x./, '') + ' ');
      if (req.url.endsWith('/interrupt')) return json({ interrupted: true }), end('aborted');
      if (req.url.endsWith('/prompt')) {
        const { text } = JSON.parse(body);
        // "keep" stays unread, as one that arrives as the run ends.
        if (text === 'keep') inbox.push({ id: 'm1', type: 'user', payload: { text } });
        return json({}), void setTimeout(end, 50, 'done');
      }
      if (req.method === 'DELETE') return inbox.splice(0), json({});
      json({ data: inbox });
    });
  }).listen(Number(args[args.indexOf('--port') + 1]), () => console.log('listening'));
} else {
  let prompt = '';
  process.stdin.on('data', (d) => (prompt += d)).on('end', async () => {
    console.log(JSON.stringify({ type: 'step_start', prompt }));
    if (prompt !== 'task') return;
    const how = await (await fetch(args[args.indexOf('--server') + 1] + '/run', { method: 'POST' })).text();
    if (how === 'aborted') console.log(JSON.stringify({ type: 'error', error: { type: 'aborted' } })), process.exit(1);
  });
}
`;

/** Runs the driver, sends `note` once the first run is at work, and returns what it printed and asked for. */
async function drive(note: { note: string; stop: boolean }) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-bin-'));
  fs.writeFileSync(path.join(bin, 'opencode'), FAKE, { mode: 0o755 });
  const log = path.join(bin, 'asked');
  const p = spawn(process.execPath, ['-e', OPENCODE_NOTES_DRIVER], { env: { ...process.env, ASKED: log, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  let out = '';
  let sent = false;
  p.stdout.on('data', (d) => {
    out += d;
    if (!sent && out.includes('step_start')) sent = p.stdin.write(`${JSON.stringify(note)}\n`);
    if (out.includes(OPENCODE_DONE)) p.stdin.end();
  });
  p.stderr.resume();
  p.stdin.write(`${JSON.stringify({ prompt: 'task', session: 'ses_x', args: [] })}\n`);
  const code = await new Promise((r) => p.on('close', r));
  const lines = out.trim().split('\n').map((l) => JSON.parse(l));
  return { code, prompts: lines.filter((l) => l.type === 'step_start').map((l) => l.prompt), types: lines.map((l) => l.type), asked: fs.readFileSync(log, 'utf8') };
}

// The stand-in is a script with a #! line, which Windows does not run.
describe('the OpenCode notes driver', { skip: process.platform === 'win32' }, () => {
  it('ends a stopped run and starts one with the note, without its error', { timeout: 20_000 }, async () => {
    const r = await drive({ note: 'stop that', stop: true });
    assert.deepEqual(r.prompts, ['task', 'stop that']);
    assert.deepEqual([r.code, r.types.includes('error'), r.types.includes('masna_stopped')], [0, false, true]);
  });

  it('opens another run with a note the run ended without reading', { timeout: 20_000 }, async () => {
    const r = await drive({ note: 'keep', stop: false });
    assert.deepEqual(r.prompts, ['task', 'keep']);
    assert.match(r.asked, /POST prompt[\s\S]*GET inbox[\s\S]*DELETE inbox\/m1/);
  });
});
