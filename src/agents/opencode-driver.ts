// OpenCode, for a run that can be given a note while it works. `opencode run` reads nothing after its
// prompt, so this driver runs inside the container: it starts an OpenCode server, points `opencode run`
// at it, and passes the person's notes to that server. The run's output and permissions are those of
// `opencode run`; only the notes go through the server's API.

/** Printed when there is nothing more to run, so the sender can close stdin. */
export const OPENCODE_DONE = '{"type":"masna_done"}';

/**
 * Reads JSON lines on stdin: first `{prompt, session, args}`, then `{note, stop}`. A note joins the
 * working run; a stop ends the run, and one with the note starts in the same session.
 */
export const OPENCODE_NOTES_DRIVER = String.raw`
const { spawn } = require('node:child_process');
const env = { ...process.env, OPENCODE_SERVER_PASSWORD: require('node:crypto').randomBytes(24).toString('hex') };
const port = 20000 + Math.floor(Math.random() * 20000);
const url = 'http://127.0.0.1:' + port;
const headers = { authorization: 'Basic ' + Buffer.from('opencode:' + env.OPENCODE_SERVER_PASSWORD).toString('base64'), 'content-type': 'application/json' };
const api = async (method, path, body) => {
  const r = await fetch(url + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(method + ' ' + path + ': ' + r.status);
  return r.status === 204 ? null : r.json().catch(() => null);
};
let job = null, run = null, working = false, interrupting = false, over = false, chain = Promise.resolve();
const queue = [];
const session = () => '/api/session/' + job.session;

const server = spawn('opencode', ['serve', '--hostname', '127.0.0.1', '--port', String(port)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
const ready = new Promise((resolve, reject) => {
  const look = (d) => { serverLog = (serverLog + d).slice(-4000); if (serverLog.includes('listening')) resolve(); };
  server.stdout.on('data', look);
  server.stderr.on('data', look);
  server.on('exit', () => reject(new Error('the OpenCode server did not start: ' + serverLog)));
  server.on('error', reject);
});

const finish = (code) => {
  over = true;
  console.log('{"type":"masna_done"}');
  server.kill();
  process.stdin.destroy();
  process.exitCode = code;
};

/** Notes the server still holds unread: taken back, to open the next run. */
const unread = async () => {
  const held = await api('GET', session() + '/inbox').catch(() => null);
  for (const item of (held && held.data) || []) {
    if (item.type !== 'user') continue;
    const taken = await api('DELETE', session() + '/inbox/' + item.id).then(() => true, () => false);
    if (taken) queue.push({ note: item.payload.text });
  }
};

const start = (prompt) => {
  run = spawn('opencode', ['run', '--server', url, ...job.args, '--session', job.session], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  // Notes wait for its first line: given earlier, one would be read before the prompt it is about.
  working = false;
  let rest = '';
  const out = (line) => {
    if (!line) return;
    // The end of a run that was stopped for a note is not the run's error.
    if (interrupting) {
      let v = null;
      try { v = JSON.parse(line); } catch {}
      if (v && v.type === 'error' && v.error && v.error.type === 'aborted') return;
    }
    process.stdout.write(line + '\n');
    if (!working) {
      working = true;
      chain = chain.then(give);
    }
  };
  run.stdout.on('data', (d) => {
    const lines = (rest + d).split('\n');
    rest = lines.pop();
    lines.forEach(out);
  });
  run.stdin.on('error', () => {});
  run.stdin.end(prompt);
  run.on('close', (code) => {
    out(rest);
    run = null;
    chain = chain.then(async () => {
      const stopped = interrupting;
      interrupting = false;
      await unread();
      // What the stopped run had said is not the answer.
      if (stopped) console.log('{"type":"masna_stopped"}');
      if (queue.length && (stopped || code === 0)) start(queue.splice(0).map((n) => n.note).join('\n\n'));
      else finish(code === null ? 1 : code);
    });
  });
};

/** Passes what is queued to the working run. */
const give = async () => {
  if (!run || !working || interrupting || over || !queue.length) return;
  if (queue.some((n) => n.stop)) {
    interrupting = true;
    // Nothing to stop yet: tried again.
    const done = await api('POST', session() + '/interrupt').then((r) => r && r.interrupted !== false, () => false);
    if (!done && run) { interrupting = false; setTimeout(() => (chain = chain.then(give)), 500); }
    return;
  }
  while (run && queue.length) {
    const sent = await api('POST', session() + '/prompt', { text: queue[0].note, delivery: 'steer', resume: false }).then(() => true, () => false);
    if (!sent) return void setTimeout(() => (chain = chain.then(give)), 500);
    queue.shift();
  }
};

require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (!job && typeof m.prompt === 'string') {
    job = m;
    ready.then(() => start(job.prompt), (e) => { console.error(e.message); finish(1); });
  } else if (typeof m.note === 'string' && !over) {
    queue.push(m);
    chain = chain.then(give);
  }
});
`;
