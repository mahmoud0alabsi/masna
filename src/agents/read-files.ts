// Codex reads files by running commands, so a planner or reviewer whose shell is taken away gets this
// instead: a small MCP server, run inside the agent's container, that can only list, read and search the
// working copy. Passed to node as its program (`node -e`), so nothing has to be copied into the image.

export const READ_FILES_SERVER = String.raw`
const fs = require('fs'), path = require('path');
const root = fs.realpathSync(process.argv[1] || '/work');
const SKIP = new Set(['.git', 'node_modules', '.venv', '__pycache__', 'dist', 'build', 'target', 'vendor']);
const MAX = 60000;
const inside = (p) => {
  const real = fs.realpathSync(path.resolve(root, p || '.'));
  if (real !== root && !real.startsWith(root + path.sep)) throw new Error('outside the repository');
  return real;
};
function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(full);
    else if (e.isFile()) yield full;
  }
}
const cut = (lines) => {
  let out = '';
  for (const l of lines) {
    if (out.length + l.length > MAX) return out + '[cut: ask for less]';
    out += l + '\n';
  }
  return out.trimEnd() || '(nothing)';
};
const run = {
  list_files: (a) => cut([...walk(inside(a.path))].map((f) => path.relative(root, f))),
  read_file: (a) => {
    const from = Math.max(1, a.from || 1);
    const all = fs.readFileSync(inside(a.path), 'utf8').replace(/\n$/, '').split('\n');
    return cut(all.slice(from - 1, from - 1 + (a.lines || 2000)).map((l, i) => (from + i) + ': ' + l));
  },
  search: (a) => {
    const re = new RegExp(a.pattern);
    const out = [];
    const start = inside(a.path);
    for (const f of fs.statSync(start).isFile() ? [start] : walk(start)) {
      if (fs.statSync(f).size > 1000000) continue;
      fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
        if (out.length < 500 && re.test(l)) out.push(path.relative(root, f) + ':' + (i + 1) + ': ' + l.slice(0, 300));
      });
    }
    return cut(out);
  },
};
const str = { type: 'string' }, int = { type: 'integer' };
const tool = (name, description, properties, required) => ({ name, description, inputSchema: { type: 'object', properties, required }, annotations: { readOnlyHint: true } });
const tools = [
  tool('list_files', 'Lists the files of the repository, or of one folder in it.', { path: str }, []),
  tool('read_file', 'Reads a file of the repository, with line numbers.', { path: str, from: int, lines: int }, ['path']),
  tool('search', 'Searches the repository for a regular expression.', { pattern: str, path: str }, ['pattern']),
];
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return;
  const send = (body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...body }) + '\n');
  if (m.method === 'initialize') return send({ result: { protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'files', version: '1' } } });
  if (m.method === 'tools/list') return send({ result: { tools } });
  if (m.method === 'ping') return send({ result: {} });
  if (m.method !== 'tools/call') return send({ error: { code: -32601, message: 'unknown method' } });
  try {
    const f = run[m.params.name];
    if (!f) throw new Error('no such tool');
    send({ result: { content: [{ type: 'text', text: f(m.params.arguments || {}) }] } });
  } catch (e) {
    send({ result: { content: [{ type: 'text', text: String(e.message) }], isError: true } });
  }
});
`;
