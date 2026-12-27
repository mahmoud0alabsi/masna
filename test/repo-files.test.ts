import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RepoFileView } from '../src/api/types.ts';
import { parsePolicy } from '../src/policy.ts';
import { applyOp, readOp, type PolicyOp } from '../src/setup/policy-form.ts';
import { checkFile, RepoFiles } from '../src/setup/repo-files.ts';
import { examplePolicyText, project } from './helpers.ts';

const lines = (a: string, b: string) => {
  const x = a.split('\n');
  const y = b.split('\n');
  return { gone: x.filter((l) => !y.includes(l)), added: y.filter((l) => !x.includes(l)) };
};
const run = (op: PolicyOp, text = examplePolicyText) => {
  const out = applyOp(text, op);
  parsePolicy(out);
  return out;
};

describe('a change made in the policy form', () => {
  it('rewrites one line and keeps every comment', () => {
    const out = run({ op: 'add-path', list: 'tripwires', index: 1, path: '**/checkout/**' });
    const d = lines(examplePolicyText, out);
    assert.equal(d.gone.length, 1);
    assert.equal(d.added.length, 1);
    assert.match(d.added[0], /"middleware\.\*", "src\/middleware\.\*", "\*\*\/checkout\/\*\*"\]$/);
    assert.equal(run({ op: 'remove-path', list: 'tripwires', index: 1, path: '**/checkout/**' }, out), examplePolicyText);
  });

  it('takes every kind of change on the example policy', () => {
    const p = (op: PolicyOp) => parsePolicy(run(op));
    assert.equal(p({ op: 'default-tier', tier: 'medium' }).defaultTier, 'medium');
    assert.equal(p({ op: 'auto-merge', tier: 'medium', action: 'auto' }).autoMerge.medium, 'auto');
    assert.equal(p({ op: 'limit', tier: 'low', key: 'max_lines', value: 50 }).sizeLimits.low?.maxLines, 50);
    assert.equal(p({ op: 'limit', tier: 'low', key: 'max_files', value: null }).sizeLimits.low?.maxFiles, undefined);
    assert.equal(p({ op: 'limit', tier: 'low', key: 'max_lines', value: null }).sizeLimits.low?.maxLines, undefined);
    assert.equal(p({ op: 'command', key: 'test_command', value: 'npm test' }).pipeline.testCommand, 'npm test');
    assert.equal(p({ op: 'rename-tripwire', index: 0, name: 'data: schema' }).tripwires[0].name, 'data: schema');
    assert.equal(p({ op: 'add-tripwire', name: 'mail', path: 'src/mail/**' }).tripwires.at(-1)?.name, 'mail');
    assert.deepEqual(p({ op: 'add-rule', tier: 'high', path: 'x/**' }).rules.at(-1), { name: 'high-risk', paths: ['x/**'], exclude: [], tier: 'high' });
    assert.equal(p({ op: 'remove-item', list: 'tripwires', index: 3 }).tripwires.length, 3);
    assert.equal(p({ op: 'remove-item', list: 'rules', index: 0 }).rules[0].name, 'tests');
  });

  it('adds what a small file does not have yet, and keeps Windows line ends', () => {
    for (const eol of ['\n', '\r\n']) {
      let text = ['# ours', 'version: 1', 'rules:', '  - name: a', '    paths:', '      - "a/**"   # keep', '    tier: low', ''].join(eol);
      const before = text;
      const ops: PolicyOp[] = [
        { op: 'add-path', list: 'rules', index: 0, path: 'b/**' },
        { op: 'add-tripwire', name: 'db', path: 'db/**' },
        { op: 'auto-merge', tier: 'low', action: 'auto' },
        { op: 'limit', tier: 'low', key: 'max_lines', value: 10 },
        { op: 'limit', tier: 'low', key: 'max_files', value: 2 },
        { op: 'limit', tier: 'medium', key: 'max_files', value: 4 },
        { op: 'command', key: 'install_command', value: 'npm ci' },
        { op: 'command', key: 'test_command', value: 'npm test' },
        { op: 'default-tier', tier: 'high' },
      ];
      for (const op of ops) text = run(op, text);
      assert.ok(text.startsWith(before.split('    tier')[0].replace(`# keep${eol}`, '# keep')), text);
      assert.equal(/[^\r]\n/.test(text), eol === '\n');
      const read = parsePolicy(text);
      assert.deepEqual(read.rules[0].paths, ['a/**', 'b/**']);
      assert.deepEqual(read.sizeLimits, { low: { maxLines: 10, maxFiles: 2 }, medium: { maxLines: undefined, maxFiles: 4 } });
      assert.deepEqual(read.pipeline, { installCommand: 'npm ci', testCommand: 'npm test' });
      text = run({ op: 'remove-path', list: 'rules', index: 0, path: 'a/**' }, text);
      assert.deepEqual(parsePolicy(text).rules[0].paths, ['b/**']);
    }
  });

  it('removes the group with its last path', () => {
    const one = 'version: 1\ntripwires:\n  - name: db\n    paths: ["db/**"]\n';
    assert.deepEqual(parsePolicy(run({ op: 'remove-path', list: 'tripwires', index: 0, path: 'db/**' }, one)).tripwires, []);
  });

  it('refuses a change it did not understand, and says where a mistake is', () => {
    assert.ok('error' in readOp({ op: 'add-path', list: 'rules', index: 0, path: 'a\nb' }));
    assert.ok('error' in readOp({ op: 'limit', tier: 'low', key: 'max_lines', value: -1 }));
    const bad = checkFile('policy', examplePolicyText.replace('tier: medium\n', 'tier: medum\n'));
    assert.ok('line' in bad && bad.line);
    assert.ok(!('status' in bad));
    assert.equal(examplePolicyText.split('\n')[bad.line! - 1].trim(), 'tier: medium');
    const yaml = checkFile('policy', 'version: 1\n  rules: [');
    assert.ok('line' in yaml && yaml.error && yaml.line);
  });
});

/** A repo in memory that answers the calls a save makes. */
function repo(files: Record<string, string>) {
  const branches = new Map([['main', { ...files }]]);
  const prs: { number: number; state: string; head: string; title: string; html_url: string }[] = [];
  const sha = (t: string) => `blob:${t.length}:${t.slice(-20)}`;
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const u = new URL(input);
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : {};
    const p = decodeURIComponent(u.pathname.replace('/repos/acme/web', ''));
    const say = (status: number, v: unknown = {}) => (status === 204 ? new Response(null, { status }) : Response.json(v, { status }));
    const at = (ref: string) => branches.get(ref.replace(/^tip-/, ''));
    if (p === '') return say(200, { default_branch: 'main' });
    let m = /^\/branches\/(.+)$/.exec(p);
    if (m) return at(m[1]) ? say(200, { commit: { sha: `tip-${m[1]}` } }) : say(404);
    m = /^\/contents\/(.+)$/.exec(p);
    if (m && method === 'GET') {
      const text = at(u.searchParams.get('ref')!)?.[m[1]];
      return text === undefined ? say(404) : say(200, { type: 'file', encoding: 'base64', content: Buffer.from(text).toString('base64'), sha: sha(text) });
    }
    if (m && method === 'PUT') {
      const on = at(body.branch)!;
      if (on[m[1]] !== undefined && body.sha !== sha(on[m[1]])) return say(409, { message: 'sha mismatch' });
      on[m[1]] = Buffer.from(body.content, 'base64').toString();
      return say(201);
    }
    if (p === '/git/refs') {
      const name = body.ref.replace('refs/heads/', '');
      if (branches.has(name)) return say(422, { message: 'Reference already exists' });
      branches.set(name, { ...at(body.sha)! });
      return say(201);
    }
    m = /^\/git\/refs\/heads\/(.+)$/.exec(p);
    if (m && method === 'PATCH') return branches.set(m[1], { ...at(body.sha)! }), say(200);
    if (m && method === 'DELETE') return branches.delete(m[1]), say(204);
    if (p === '/pulls' && method === 'GET') return say(200, prs.filter((x) => `acme:${x.head}` === u.searchParams.get('head')).toReversed());
    if (p === '/pulls') {
      prs.push({ number: prs.length + 7, state: 'open', head: body.head, title: body.title, html_url: `https://github.com/acme/web/pull/${prs.length + 7}` });
      return say(201, prs.at(-1));
    }
    return say(404);
  }) as unknown as typeof globalThis.fetch;
  return { branches, prs, fetch };
}

const web = project('web', { pushTokenEnv: 'WEB_PUSH' });
const make = (files: Record<string, string>) => {
  const gh = repo(files);
  const it = new RepoFiles({ env: { WEB_PUSH: 'secret' }, fetch: gh.fetch });
  return { gh, it, view: async (file: 'policy' | 'rules') => (await it.view(web, file)) as RepoFileView };
};

describe('saving a file from the Rules page', () => {
  it('opens a pull request on its own branch, then adds to it', async () => {
    const { gh, it: files, view } = make({ '.masna/policy.yml': examplePolicyText });
    const v = await view('policy');
    assert.equal(v.state, 'present');
    assert.equal(v.policy?.defaultTier, 'high');
    const next = applyOp(v.text!, { op: 'default-tier', tier: 'medium' });
    assert.deepEqual(await files.save(web, 'policy', next, v.blob, 'Loosen'), { pr: 7, url: 'https://github.com/acme/web/pull/7', opened: true });
    assert.equal(gh.branches.get('main')!['.masna/policy.yml'], examplePolicyText, 'the default branch is untouched');
    assert.equal(gh.branches.get('masna/edit-policy')!['.masna/policy.yml'], next);

    const again = await view('policy');
    assert.equal(again.pending, next);
    assert.equal(again.pendingPolicy?.defaultTier, 'medium');
    assert.equal(again.text, examplePolicyText);
    const third = applyOp(next, { op: 'default-tier', tier: 'low' });
    assert.deepEqual(await files.save(web, 'policy', third, again.blob, ''), { pr: 7, url: 'https://github.com/acme/web/pull/7', opened: false });
    assert.equal(gh.prs.length, 1);
  });

  it('writes a MASNA.md that was not there', async () => {
    const { gh, it: files, view } = make({});
    const v = await view('rules');
    assert.equal(v.state, 'missing');
    assert.equal(v.blob, null);
    assert.ok('pr' in (await files.save(web, 'rules', '## Project\nA thing.\n', null, '')));
    assert.equal(gh.branches.get('masna/edit-rules')!['MASNA.md'], '## Project\nA thing.\n');
  });

  it('refuses a broken policy, an unchanged file, and one that changed underneath', async () => {
    const { gh, it: files, view } = make({ '.masna/policy.yml': examplePolicyText });
    const v = await view('policy');
    const status = async (text: string, blob: string | null) => ((await files.save(web, 'policy', text, blob, '')) as { status: number }).status;
    assert.equal(await status('version: 2', v.blob), 400);
    assert.equal(await status(examplePolicyText, v.blob), 409);
    gh.branches.get('main')!['.masna/policy.yml'] += '# someone else\n';
    assert.equal(await status(`${examplePolicyText}# mine\n`, v.blob), 409);
    assert.equal(gh.prs.length, 0);
    assert.ok(!gh.branches.has('masna/edit-policy'));
  });
});
