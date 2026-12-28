import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { realExec, type AgentResult, type RunOptions } from '../src/agents/runner.ts';
import type { FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Workspace } from '../src/git/workspace.ts';
import { Ledger } from '../src/ledger.ts';
import { parsePolicy } from '../src/policy.ts';
import { Pipeline } from '../src/tasks/pipeline.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { buildHistory } from '../src/api/history.ts';
import * as lock from '../src/tasks/test-lock.ts';
import { resolveWorkflow, withTestFirst, workflowProblems, parseWorkflow, type TestFirstMode } from '../src/workflow/workflow.ts';
import type { AgentRole } from '../src/tasks/types.ts';
import { project } from './helpers.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sf-tf-'));
const write = (root: string, f: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
  fs.writeFileSync(path.join(root, f), text);
};
const read = (root: string, f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const fence = (o: unknown) => '```json\n' + JSON.stringify(o) + '\n```';

const patch = (file: string, o: { del?: string[]; add?: string[]; created?: boolean; deleted?: boolean } = {}) =>
  [`diff --git a/${file} b/${file}`, ...(o.created ? ['new file mode 100644'] : []), ...(o.deleted ? ['deleted file mode 100644'] : []), '@@ -1 +1 @@', ...(o.del ?? []).map((l) => `-${l}`), ...(o.add ?? []).map((l) => `+${l}`)].join('\n');

describe('guarding existing tests', () => {
  const what = (p: string, allowed: string[] = []) => lock.weakenedTests(p, allowed).map((w) => w.file);

  it('flags an existing test that is edited, deleted or skipped', () => {
    assert.deepEqual(what(patch('test/a.test.ts', { del: ['assert.equal(1, 1)'], add: ['assert.ok(true)'] })), ['test/a.test.ts']);
    assert.deepEqual(what(patch('test/a.test.ts', { deleted: true, del: ['it()'] })), ['test/a.test.ts']);
    assert.deepEqual(what(patch('test/a.test.ts', { add: ["it.skip('x', () => {})"] })), ['test/a.test.ts']);
    assert.deepEqual(what(patch('tests/test_a.py', { add: ['@pytest.mark.skip'] })), ['tests/test_a.py']);
  });

  it('flags changes to how tests run', () => {
    assert.deepEqual(what(patch('vitest.config.ts', { add: ["exclude: ['test/**']"] })), ['vitest.config.ts']);
    assert.deepEqual(what(patch('package.json', { del: ['  "test": "node --test",'], add: ['  "test": "true",'] })), ['package.json']);
  });

  it('allows new tests, added cases, source changes and what the plan listed', () => {
    assert.deepEqual(what(patch('test/b.test.ts', { created: true, add: ["it('x', () => {})"] })), []);
    assert.deepEqual(what(patch('test/a.test.ts', { add: ["it('more', () => {})"] })), []);
    assert.deepEqual(what(patch('src/a.ts', { del: ['old'], add: ['new'] })), []);
    assert.deepEqual(what(patch('package.json', { del: ['  "left-pad": "1",'] })), []);
    assert.deepEqual(what(patch('test/a.test.ts', { del: ['x'] }), ['test/a.test.ts']), []);
  });

  it('says when the new tests did not all run', () => {
    const c = (passed: number, skipped = 0) => ({ passed, failed: 0, skipped });
    assert.equal(lock.missingTests(c(3), c(5), 2), null);
    assert.match(lock.missingTests(c(3), c(3), 2)!, /3 tests ran, but at least 5/);
    assert.match(lock.missingTests(c(3), c(5, 1), 2)!, /skipped/);
  });
});

describe('the lock', () => {
  it('puts a changed or deleted locked file back', () => {
    const [repo, vault] = [tmp(), tmp()];
    write(repo, 'test/a.test.ts', 'right');
    const hashes = lock.keep(repo, vault, ['test/a.test.ts']);
    assert.deepEqual(lock.restore(repo, vault, hashes), []);
    write(repo, 'test/a.test.ts', 'weak');
    assert.deepEqual(lock.restore(repo, vault, hashes), ['test/a.test.ts']);
    fs.rmSync(path.join(repo, 'test'), { recursive: true });
    lock.restore(repo, vault, hashes);
    assert.equal(read(repo, 'test/a.test.ts'), 'right');
  });

  it('never writes or mounts through a link an agent left behind', () => {
    const [repo, vault, outside] = [tmp(), tmp(), tmp()];
    write(repo, 'test/a.test.ts', 'right');
    const hashes = lock.keep(repo, vault, ['test/a.test.ts']);
    write(outside, 'a.test.ts', 'host file');
    fs.rmSync(path.join(repo, 'test'), { recursive: true });
    fs.symlinkSync(outside, path.join(repo, 'test'));
    assert.deepEqual(lock.lockMounts(repo, ['test/a.test.ts']), []);
    lock.restore(repo, vault, hashes);
    assert.equal(read(outside, 'a.test.ts'), 'host file');
    assert.equal(fs.lstatSync(path.join(repo, 'test')).isDirectory(), true);
    assert.equal(lock.lockMounts(repo, ['test/a.test.ts'])[0].container, '/work/test/a.test.ts');
  });
});

describe('test-first settings', () => {
  it('are off in Standard, on in Careful, and approval needs a separate writer', () => {
    assert.equal(resolveWorkflow(undefined).settings.testFirst, 'off');
    assert.equal(resolveWorkflow({ preset: 'careful', overrides: {} }).settings.testFirst, 'separate');
    assert.deepEqual(parseWorkflow({ preset: 'standard', test_first: 'hidden', test_approval: 'on' })!.overrides, { testFirst: 'hidden', testApproval: true });
    assert.ok(workflowProblems(resolveWorkflow({ preset: 'standard', overrides: { testApproval: true } }).settings).length);
    const one = withTestFirst(resolveWorkflow({ preset: 'careful', overrides: { testApproval: true } }), 'off');
    assert.equal(one.settings.testApproval, false);
    assert.throws(() => withTestFirst(resolveWorkflow(undefined), 'sometimes'));
  });
});

// The whole path with real git and a real test command; only the agents are scripted.
const CHECK = `import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { add } from '../src/math.mjs';\n`;
const VISIBLE = `${CHECK}test('adds two numbers', () => assert.equal(add(2, 3), 5));\n`;
const HOLDOUT = `${CHECK}test('adds negative numbers', () => assert.equal(add(-2, -3), -5));\n`;
const GOOD = 'export const add = (a, b) => a + b;\n';
const SPECIAL = 'export const add = () => 5;\n';

type Script = (repo: string, o: RunOptions) => string | void;

async function setup(mode: TestFirstMode, overrides: Record<string, unknown> = {}, agentName = 'fake') {
  const root = tmp();
  const seed = path.join(root, 'seed');
  write(seed, 'src/math.mjs', 'export const add = () => 0;\n');
  write(seed, 'test/old.test.mjs', `import { test } from 'node:test';\ntest('old', () => {});\n`);
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd });
  git(seed, 'init', '-q', '-b', 'main');
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'seed');
  const bare = path.join(root, 'origin.git');
  git(root, 'clone', '-q', '--bare', seed, bare);

  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const store = new TaskStore(ledger);
  const p = project('web', { pipeline: true, pushTokenEnv: 'WEB_PUSH' });
  const cfg: FactoryConfig = { home: path.join(root, 'home'), deployment: 'individual', projects: [p] };
  const ws = new Workspace(realExec);
  const policy = parsePolicy('version: 1\npipeline:\n  test_command: node --test --test-reporter=spec test/*.test.mjs\n');
  const calls: { role: AgentRole; prompt: string; locked: string[]; files: string[]; session?: RunOptions['session'] }[] = [];
  const scripts: Partial<Record<AgentRole, Script[]>> = {};
  const prs: { body: string; draft: boolean }[] = [];
  const pushedFiles: string[][] = [];
  let repoDir = '';
  const PLAN = `## Steps\n1. Add numbers\n\n${fence({ files: ['src/math.mjs'], steps: ['Add numbers'], tests: ['adds two numbers'] })}`;
  const pipe = new Pipeline({
    store,
    cfg,
    env: { WEB_PUSH: 'x', GITHUB_TOKEN: 'x' },
    runnerFor: () => ({
      name: agentName,
      run: async (o: RunOptions): Promise<AgentResult> => {
        repoDir = o.workdir;
        if (o.session && !o.session.resume) write(o.session.dir, `-work/${o.session.id}.jsonl`, '{}');
        calls.push({ role: o.role, session: o.session, prompt: o.prompt, locked: (o.locked ?? []).map((m) => m.container), files: fs.readdirSync(path.join(o.workdir, 'test')).sort() });
        const out = scripts[o.role]?.shift()?.(o.workdir, o) ?? (o.role === 'plan' ? PLAN : o.role === 'review' ? fence({ findings: [] }) : 'done');
        return { ok: true, exitCode: 0, output: out, usage: null, timedOut: false, raw: out };
      },
    }),
    sandbox: {
      available: async () => true,
      run: async (o) => {
        const env = { ...process.env };
        delete env.NODE_TEST_CONTEXT;
        const [cmd, args] = process.platform === 'win32' ? ['cmd.exe', ['/d', '/c', o.command[2]]] : [o.command[0], o.command.slice(1)];
        const r = await realExec(cmd, args, { cwd: o.workdir, env, timeoutMs: 60_000, cleanEnv: true } as never);
        return r;
      },
    },
    workspace: {
      clone: (o) => ws.clone({ ...o, url: bare }),
      fetchBranch: (o) => ws.fetchBranch({ ...o, url: bare }),
      push: async (o) => {
        await ws.push({ ...o, url: bare });
        pushedFiles.push(execFileSync('git', ['ls-tree', '-r', '--name-only', o.branch], { cwd: bare }).toString().trim().split('\n'));
      },
      pushPrBranch: (o) => ws.pushPrBranch({ ...o, url: bare }),
      mergeDefault: (o) => ws.mergeDefault({ ...o, url: bare }),
      fetchPr: (o) => ws.fetchPr({ ...o, url: bare }),
      publish: async () => {},
      reset: (d) => ws.reset(d),
      diff: (d, b) => ws.diff(d, b),
      commitAll: (d, m, a) => ws.commitAll(d, m, a),
      head: (d) => ws.head(d),
      treeHash: (d) => ws.treeHash(d),
      treeOf: (d, r) => ws.treeOf(d, r),
      changedSince: (d, t) => ws.changedSince(d, t),
      restorePaths: (d, t, x) => ws.restorePaths(d, t, x),
      isAncestor: (d, s) => ws.isAncestor(d, s),
      resetTo: (d, s) => ws.resetTo(d, s),
    },
    writerFor: () => ({
      createPullRequest: async (o) => (prs.push(o as never), { number: 7, url: 'https://github.com/acme/web/pull/7' }),
      updatePullRequest: async () => {},
      setDraft: async () => {},
      branchProtected: async () => true,
      upsertComment: async () => {},
      replyToReviewComment: async () => {},
      postComment: async () => {},
      resolveReviewThreads: async () => 0,
    }),
    trackerFor: () => null,
    loadPolicy: async () => ({ policy, defaultBranch: 'main' }),
    enqueue: async () => {},
    log: () => {},
  });
  const wf = resolveWorkflow({ preset: 'standard', overrides: { testFirst: mode, screenshots: false, ...overrides } });
  const task = await store.create({ project: 'web', source: 'dashboard', title: 'Add', body: 'add numbers', workflow: wf });
  const run = async () => {
    for (let i = 0; i < 20; i++) await pipe.advance(task.id);
    return (await store.get(task.id))!;
  };
  const approvePlan = async () => {
    await run();
    await pipe.approve(task.id, { email: 'dev@example.com' });
    return run();
  };
  const writer = (files: Record<string, string>, cases: unknown[] = [{ name: 'adds two numbers', file: 'test/math.test.mjs' }]): Script => (repo) => {
    for (const [f, t] of Object.entries(files)) write(repo, f, t);
    return fence({ tests: cases });
  };
  const builder = (code: string, extra?: (repo: string) => void, out = 'done'): Script => (repo) => {
    write(repo, 'src/math.mjs', code);
    extra?.(repo);
    return out;
  };
  return { ledger, pipe, store, task, run, approvePlan, calls, scripts, prs, pushedFiles, writer, builder, repo: () => repoDir };
}

describe('test-first pipeline', () => {
  it('writes tests, sees them fail, locks them and opens a PR with the proof', async () => {
    const s = await setup('separate');
    s.scripts.tests = [s.writer({ 'test/math.test.mjs': VISIBLE, 'src/math.mjs': GOOD })];
    s.scripts.build = [s.builder(GOOD)];
    const t = await s.approvePlan();
    assert.equal(t.state, 'pr_open', t.stuckReason ?? '');
    assert.deepEqual(s.calls.map((c) => c.role), ['plan', 'tests', 'build', 'review']);
    assert.deepEqual(s.calls[2].locked, ['/work/test/math.test.mjs']);
    // The plan could not name the writer's files, so they are not work outside the plan.
    assert.ok(!t.findings.some((f) => /did not list/.test(f.message)), JSON.stringify(t.findings));
    assert.match(s.calls[2].prompt, /## Locked tests/);
    assert.match(s.prs[0].body, /\*\*Written first\*\* ✅ 1 test: failed before the change, pass now/);
    const view = (await s.pipe.testView(t.id))!;
    assert.equal(view.red, 'failed');
  });

  it('puts a weakened locked test back, and the change is sent to be fixed', async () => {
    const s = await setup('separate', { fixRounds: 1 });
    s.scripts.tests = [s.writer({ 'test/math.test.mjs': VISIBLE })];
    s.scripts.build = [s.builder('export const add = () => 1;\n', (repo) => write(repo, 'test/math.test.mjs', `${CHECK}test('adds two numbers', () => {});\n`))];
    s.scripts.fix = [s.builder(GOOD)];
    const t = await s.approvePlan();
    assert.equal(t.state, 'pr_open', t.stuckReason ?? '');
    assert.equal(read(s.repo(), 'test/math.test.mjs'), VISIBLE);
    assert.deepEqual((await s.pipe.testView(t.id))!.restored, ['test/math.test.mjs']);
  });

  it('asks you when the new tests already pass', async () => {
    const s = await setup('separate');
    const weak = s.writer({ 'test/math.test.mjs': `${CHECK}test('adds two numbers', () => {});\n` });
    s.scripts.tests = [weak, weak];
    const t = await s.approvePlan();
    assert.equal(t.state, 'test_review');
    assert.equal((await s.pipe.testView(t.id))!.waiting!.why, 'not_red');
    assert.equal(s.calls.filter((c) => c.role === 'build').length, 0);
  });

  it('has the second reviewer read the rewrite too, and shows you what is still open', async () => {
    const s = await setup('separate', { review: 'debate' });
    const tests = s.writer({ 'test/math.test.mjs': VISIBLE });
    s.scripts.tests = [tests, tests];
    s.scripts.challenge = [() => fence({ problems: ['no negative numbers'] }), () => fence({ problems: ['still no negative numbers'] })];
    s.scripts.build = [s.builder(GOOD)];
    const t = await s.approvePlan();
    const writing = s.calls.slice(0, s.calls.findIndex((c) => c.role === 'build')).map((c) => c.role);
    assert.deepEqual(writing, ['plan', 'tests', 'challenge', 'tests', 'challenge']);
    assert.match(s.calls.filter((c) => c.role === 'challenge')[1].prompt, /rewritten after a first check[\s\S]*- no negative numbers/);
    assert.deepEqual((await s.pipe.testView(t.id))!.concerns, ['still no negative numbers']);
    const history = buildHistory(t, await s.ledger.events({ project: 'web' }), await s.store.runs(t.id), null);
    const texts = history.map((h) => h.text);
    assert.ok(texts.includes('Sent the tests back to the writer: the second reviewer found 1 problem'), texts.join('\n'));
    const rewritten = history.find((h) => h.text.startsWith('Tests rewritten after review, in'))!;
    assert.equal(rewritten.chip, 'Write tests');
    assert.match(rewritten.note!, /still no negative numbers/);
  });

  it('sends a rewrite to the test writer\'s own session, with its files still there', async () => {
    const s = await setup('separate', {}, 'claude-code');
    const weak = s.writer({ 'test/math.test.mjs': `${CHECK}test('nothing', () => assert.ok(true));\n` });
    s.scripts.tests = [weak, s.writer({ 'test/math.test.mjs': VISIBLE })];
    s.scripts.build = [s.builder(GOOD)];
    const t = await s.approvePlan();
    const [first, second] = s.calls.filter((c) => c.role === 'tests');
    assert.equal(first.session!.resume, false);
    assert.deepEqual([second.session!.resume, second.session!.id], [true, first.session!.id]);
    assert.match(second.prompt, /^Fix this in your tests/);
    assert.ok(second.files.includes('math.test.mjs'), 'the files it wrote are where it left them');
    assert.equal(t.state, 'pr_open', t.stuckReason ?? '');
  });

  const HIDDEN_CASES = [{ name: 'adds two numbers', file: 'test/math.test.mjs' }, { name: 'adds negative numbers', file: 'test/holdout.test.mjs', hidden: true }];
  const you = { email: 'dev@example.com' };

  it('continues the writer when you ask for other hidden tests, with the ones it wrote put back', async () => {
    const s = await setup('hidden', { testApproval: true }, 'claude-code');
    const w = s.writer({ 'test/math.test.mjs': VISIBLE, 'test/holdout.test.mjs': HOLDOUT }, HIDDEN_CASES);
    s.scripts.tests = [w, w];
    await s.approvePlan();
    await s.pipe.reviseTests(s.task.id, 'also add large numbers', you);
    await s.run();
    const [first, second] = s.calls.filter((c) => c.role === 'tests');
    assert.deepEqual([second.session!.resume, second.session!.id], [true, first.session!.id]);
    assert.ok(second.files.includes('math.test.mjs') && second.files.includes('holdout.test.mjs'), second.files.join());
  });

  it('gives a new writer a clean copy when the old session is too old', async () => {
    const s = await setup('separate', { testApproval: true }, 'claude-code');
    const w = s.writer({ 'test/math.test.mjs': VISIBLE });
    s.scripts.tests = [w, w];
    await s.approvePlan();
    const key = `session:${s.task.id}:tests`;
    await s.store.setCursor(key, JSON.stringify({ ...JSON.parse((await s.store.getCursor(key))!), at: 0 }));
    await s.pipe.reviseTests(s.task.id, 'other tests', you);
    await s.run();
    const second = s.calls.filter((c) => c.role === 'tests')[1];
    assert.equal(second.session!.resume, false);
    assert.ok(!second.files.includes('math.test.mjs'), 'no rejected tests in its way');
  });

  it('continues the writer for a test the builder disputed, although the code changed since', async () => {
    const s = await setup('separate', {}, 'claude-code');
    const w = s.writer({ 'test/math.test.mjs': VISIBLE });
    s.scripts.tests = [w, w];
    s.scripts.build = [s.builder('export const add = () => 6;\n', undefined, fence({ disputes: [{ test: 'adds two numbers', reason: 'the task says otherwise' }] })), s.builder(GOOD)];
    await s.approvePlan();
    await s.pipe.reviseTests(s.task.id, 'the builder is right', you);
    await s.run();
    const [first, second] = s.calls.filter((c) => c.role === 'tests');
    assert.deepEqual([second.session!.resume, second.session!.id], [true, first.session!.id]);
  });

  it('keeps hidden tests from the builder, catches code made for the visible ones, and commits them at the end', async () => {
    const s = await setup('hidden');
    const cases = [{ name: 'adds two numbers', file: 'test/math.test.mjs' }, { name: 'adds negative numbers', file: 'test/holdout.test.mjs', hidden: true }];
    s.scripts.tests = [s.writer({ 'test/math.test.mjs': VISIBLE, 'test/holdout.test.mjs': HOLDOUT }, cases)];
    s.scripts.build = [s.builder(SPECIAL)];
    s.scripts.fix = [s.builder(GOOD)];
    const t = await s.approvePlan();
    assert.equal(t.state, 'pr_open', t.stuckReason ?? '');
    for (const c of s.calls.filter((x) => x.role === 'build' || x.role === 'fix' || x.role === 'review')) {
      assert.ok(!c.files.includes('holdout.test.mjs'), `${c.role} saw the hidden test`);
    }
    const fix = s.calls.find((c) => c.role === 'fix')!;
    assert.match(fix.prompt, /A hidden test failed[\s\S]*adds negative numbers/);
    assert.ok(!fix.prompt.includes('add(-2, -3)'), 'the test code never reaches the builder');
    assert.ok(s.pushedFiles.at(-1)!.includes('test/holdout.test.mjs'));
    assert.match(s.prs[0].body, /2 tests, 1 hidden from the builder/);
  });

  it('waits for your approval, and sends your notes back to the writer', async () => {
    const s = await setup('separate', { testApproval: true });
    s.scripts.tests = [s.writer({ 'test/math.test.mjs': VISIBLE }), s.writer({ 'test/math.test.mjs': VISIBLE })];
    s.scripts.build = [s.builder(GOOD)];
    let t = await s.approvePlan();
    assert.equal(t.state, 'test_review');
    assert.match((await s.pipe.testView(t.id))!.files[0].content, /adds two numbers/);
    assert.equal((await s.pipe.reviseTests(t.id, 'also check zero', { email: 'dev@example.com' })).ok, true);
    t = await s.run();
    assert.equal(t.state, 'test_review');
    assert.match(s.calls.filter((c) => c.role === 'tests')[1].prompt, /also check zero/);
    await s.pipe.approveTests(t.id, { email: 'dev@example.com' });
    t = await s.run();
    assert.equal(t.state, 'pr_open', t.stuckReason ?? '');
  });

  it('asks you when the builder says a locked test is wrong', async () => {
    const s = await setup('separate');
    s.scripts.tests = [s.writer({ 'test/math.test.mjs': VISIBLE })];
    s.scripts.build = [s.builder('export const add = () => 6;\n', undefined, fence({ disputes: [{ test: 'adds two numbers', reason: 'the task says otherwise' }] })), s.builder(GOOD)];
    let t = await s.approvePlan();
    assert.equal(t.state, 'test_review');
    assert.equal((await s.pipe.testView(t.id))!.waiting!.disputes![0].reason, 'the task says otherwise');
    await s.pipe.approveTests(t.id, { email: 'dev@example.com' }, 'five is right');
    t = await s.run();
    assert.equal(t.state, 'pr_open', t.stuckReason ?? '');
    assert.match(s.calls.filter((c) => c.role === 'build')[1].prompt, /kept the tests as they are: five is right/);
  });

  it('blocks a change that guts an existing test, with test-first off', async () => {
    const s = await setup('off', { fixRounds: 0 });
    s.scripts.build = [s.builder(GOOD, (repo) => write(repo, 'test/old.test.mjs', `import { test } from 'node:test';\ntest.skip('old', () => {});\n`))];
    const t = await s.approvePlan();
    assert.equal(t.state, 'stuck');
    assert.ok(t.findings.some((f) => /Guarded test: `test\/old.test.mjs`/.test(f.message)));
  });
});

describe('the test guard and planned deletions', () => {
  const gone = (file: string, line: string) => `diff --git a/${file} b/${file}\ndeleted file mode 100644\n--- a/${file}\n+++ /dev/null\n@@ -1 +0,0 @@\n-${line}\n`;
  const patch = gone('package.json', '  "test": "node --test",') + gone('test/old.test.ts', "it('adds', () => {});");

  it('allows deleting what the approved plan lists for deletion, and nothing else', () => {
    assert.deepEqual(lock.weakenedTests(patch).map((w) => w.file), ['package.json', 'test/old.test.ts']);
    assert.deepEqual(lock.weakenedTests(patch, [], ['package.json']).map((w) => w.file), ['test/old.test.ts']);
    assert.deepEqual(lock.guardFindings(patch, [], ['package.json', 'test/old.test.ts']), []);
  });

  it('still blocks editing a file that was only listed for deletion', () => {
    const edit = 'diff --git a/package.json b/package.json\n--- a/package.json\n+++ b/package.json\n@@ -1 +1 @@\n-  "test": "node --test",\n+  "test": "true",\n';
    assert.deepEqual(lock.weakenedTests(edit, [], ['package.json']).map((w) => w.what), ['changes the test script']);
  });
});
