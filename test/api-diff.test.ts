import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, beforeEach, describe, it } from 'node:test';
import type { FactoryConfig } from '../src/config.ts';
import { SpendStore } from '../src/cost/spend.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { ProofStore } from '../src/proof/store.ts';
import { createServer } from '../src/server.ts';
import { FactoryService } from '../src/service.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { dismissedKey, findingKey } from '../src/tasks/asks.ts';
import type { ChangedFile } from '../src/types.ts';
import { diffSnapshotKey, snapshotOf } from '../src/tasks/diff-snapshot.ts';
import { MAX_DIFF_BYTES, parseUnifiedDiff, prDiff, readDiff, taskDiff, taskFileLines, testLockKey, testsForReading } from '../src/api/diff.ts';
import { mechanicalRule, splitReading, testedStem } from '../src/api/reading.ts';
import { taskRows, type ApiDeps } from '../src/api/views.ts';
import { pr as prFacts, FakeHost, project } from './helpers.ts';

const f = (p: string, status = 'modified', additions = 10, deletions = 2, previousPath?: string): ChangedFile => ({ path: p, status, additions, deletions, previousPath });

const DIFF = [
  'diff --git a/src/lib/money.ts b/src/lib/money.ts',
  'index 1111111..2222222 100644',
  '--- a/src/lib/money.ts',
  '+++ b/src/lib/money.ts',
  '@@ -1,4 +1,5 @@',
  ' export function cents(text: string) {',
  '-  return Number(text) * 100;',
  '+  const n = Number(text);',
  '+  return Math.round(n * 100);',
  ' }',
  ' ',
  '@@ -20,3 +21,3 @@ export function format(c: number) {',
  '   const sign = c < 0;',
  '--- a dashed line that was removed',
  '+++ a plus line that was added',
  '   return sign;',
  'diff --git a/src/lib/new.ts b/src/lib/new.ts',
  'new file mode 100644',
  'index 0000000..3333333',
  '--- /dev/null',
  '+++ b/src/lib/new.ts',
  '@@ -0,0 +1,2 @@',
  '+export const a = 1;',
  '+export const b = 2;',
  '\\ No newline at end of file',
  'diff --git a/src/old.ts b/src/old.ts',
  'deleted file mode 100644',
  'index 4444444..0000000',
  '--- a/src/old.ts',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-export {};',
  'diff --git a/src/was.ts b/src/now.ts',
  'similarity index 100%',
  'rename from src/was.ts',
  'rename to src/now.ts',
  'diff --git a/src/a b.ts b/src/c d.ts',
  'similarity index 90%',
  'rename from src/a b.ts',
  'rename to src/c d.ts',
  'index 5555555..6666666 100644',
  '--- a/src/a b.ts\t',
  '+++ b/src/c d.ts\t',
  '@@ -3 +3 @@',
  '-one',
  '+two',
  'diff --git a/public/logo.png b/public/logo.png',
  'new file mode 100644',
  'index 0000000..7777777',
  'Binary files /dev/null and b/public/logo.png differ',
  'diff --git "a/docs/na\\303\\257ve.md" "b/docs/na\\303\\257ve.md"',
  'index 8888888..9999999 100644',
  '--- "a/docs/na\\303\\257ve.md"',
  '+++ "b/docs/na\\303\\257ve.md"',
  '@@ -1 +1 @@',
  '-old',
  '+new',
  '',
].join('\n');

describe('parseUnifiedDiff', () => {
  const { files, capped } = parseUnifiedDiff(DIFF);
  const by = (p: string) => files.find((x) => x.path === p)!;

  it('lists every file in the order of the diff, with what happened to it', () => {
    assert.equal(capped, false);
    assert.deepEqual(files.map((x) => [x.path, x.status, x.additions, x.deletions]), [
      ['src/lib/money.ts', 'modified', 3, 2],
      ['src/lib/new.ts', 'added', 2, 0],
      ['src/old.ts', 'removed', 0, 1],
      ['src/now.ts', 'renamed', 0, 0],
      ['src/c d.ts', 'renamed', 1, 1],
      ['public/logo.png', 'added', 0, 0],
      ['docs/naïve.md', 'modified', 1, 1],
    ]);
  });

  it('numbers each line on both sides and keeps the hunk heading', () => {
    const m = by('src/lib/money.ts');
    assert.equal(m.hunks.length, 2);
    assert.deepEqual(m.hunks[0].lines.map((l) => [l.kind, l.old, l.new, l.text]), [
      ['ctx', 1, 1, 'export function cents(text: string) {'],
      ['del', 2, null, '  return Number(text) * 100;'],
      ['add', null, 2, '  const n = Number(text);'],
      ['add', null, 3, '  return Math.round(n * 100);'],
      ['ctx', 3, 4, '}'],
      ['ctx', 4, 5, ''],
    ]);
    assert.deepEqual([m.hunks[1].oldStart, m.hunks[1].newStart, m.hunks[1].section], [20, 21, 'export function format(c: number) {']);
  });

  it('takes a removed line that starts with dashes for a line, not a file header', () => {
    const lines = by('src/lib/money.ts').hunks[1].lines;
    assert.deepEqual(lines.map((l) => [l.kind, l.text]), [['ctx', '  const sign = c < 0;'], ['del', '-- a dashed line that was removed'], ['add', '++ a plus line that was added'], ['ctx', '  return sign;']]);
  });

  it('marks the last line of a file that has no line break at its end', () => {
    const lines = by('src/lib/new.ts').hunks[0].lines;
    assert.equal(lines[0].noNewline, undefined);
    assert.equal(lines[1].noNewline, true);
    assert.equal(lines.length, 2);
  });

  it('reads renames (pure and changed), paths with spaces and quoted paths', () => {
    assert.equal(by('src/now.ts').previousPath, 'src/was.ts');
    assert.equal(by('src/now.ts').hunks.length, 0);
    assert.equal(by('src/c d.ts').previousPath, 'src/a b.ts');
    assert.deepEqual(by('src/c d.ts').hunks[0].lines.map((l) => [l.old, l.new]), [[3, null], [null, 3]]);
    assert.equal(by('docs/naïve.md').hunks[0].lines.length, 2);
  });

  it('says a binary file is binary and has no lines', () => {
    assert.deepEqual([by('public/logo.png').binary, by('public/logo.png').hunks.length], [true, 0]);
    assert.equal(by('src/lib/money.ts').binary, false);
    const patch = parseUnifiedDiff('diff --git a/x.bin b/x.bin\nindex 1..2 100644\nGIT binary patch\nliteral 5\nzcmZ\n\ndiff --git a/y.ts b/y.ts\n--- a/y.ts\n+++ b/y.ts\n@@ -1 +1 @@\n-a\n+b\n').files;
    assert.deepEqual(patch.map((x) => [x.path, x.binary, x.additions]), [['x.bin', true, 0], ['y.ts', false, 1]]);
  });

  it('cuts a very long file at the cap and says how many lines it left out, still counting them', () => {
    const body = Array.from({ length: 50 }, (_, i) => `+line ${i}`).join('\n');
    const text = `diff --git a/big.ts b/big.ts\nnew file mode 100644\n--- /dev/null\n+++ b/big.ts\n@@ -0,0 +1,50 @@\n${body}\ndiff --git a/after.ts b/after.ts\n--- a/after.ts\n+++ b/after.ts\n@@ -1 +1 @@\n-a\n+b\n`;
    const r = parseUnifiedDiff(text, { maxFileLines: 10 });
    assert.equal(r.capped, true);
    assert.deepEqual([r.files[0].hunks[0].lines.length, r.files[0].cut, r.files[0].additions, r.files[0].dropped], [10, 40, 50, false]);
    assert.deepEqual([r.files[1].path, r.files[1].hunks[0].lines.length, r.files[1].cut], ['after.ts', 2, 0]);
  });

  it('stops sending lines once the whole diff is over its cap: later files are named without lines', () => {
    const one = (name: string) => `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1,2 +1,2 @@\n-a\n-b\n+c\n+d\n`;
    const r = parseUnifiedDiff(one('1.ts') + one('2.ts') + one('3.ts'), { maxTotalLines: 6 });
    assert.deepEqual(r.files.map((x) => [x.path, x.hunks.reduce((n, h) => n + h.lines.length, 0), x.cut, x.dropped, x.additions]), [['1.ts', 4, 0, false, 2], ['2.ts', 2, 2, false, 2], ['3.ts', 0, 4, true, 2]]);
    assert.equal(r.capped, true);
  });

  it('drops the file a diff cut at the byte limit ends in', () => {
    const text = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/b.ts b/b.ts\n--- a/b.ts\n+++ b/b.ts\n@@ -1,9 +1,9 @@\n-a\n+b\n ha';
    const r = parseUnifiedDiff(text, { truncated: true });
    assert.deepEqual(r.files.map((x) => [x.path, x.dropped, x.hunks.length]), [['a.ts', false, 1], ['b.ts', true, 0]]);
    assert.equal(r.capped, true);
  });

  it('reads nothing from an empty or foreign text', () => {
    assert.deepEqual(parseUnifiedDiff('').files, []);
    assert.deepEqual(parseUnifiedDiff('hello\nworld\n').files, []);
  });
});

describe('the reading split', () => {
  const tests = { locked: ['src/lib/accounts.test.ts', 'src/lib/csv.accounts.test.ts', 'src/ui/__tests__/Form.test.tsx'], failedBefore: true, passNow: true };
  const groupOf = (file: ChangedFile, over: Partial<Parameters<typeof splitReading>[0]> = {}) => splitReading({ files: [file], tests, ...over }).files[0];

  it('knows which paths are mechanical, and only those', () => {
    const kinds = (paths: string[]) => paths.map((p) => mechanicalRule(p)?.kind ?? null);
    assert.deepEqual(kinds(['src/a.test.ts', 'pkg/money_test.go', 'tests/test_money.py', 'test/helpers.ts', 'e2e/login.ts', 'src/__mocks__/api.ts']), ['test', 'test', 'test', 'test', 'test', 'test']);
    assert.deepEqual(kinds(['src/__snapshots__/a.snap', 'a.snap']), ['snapshot', 'snapshot']);
    assert.deepEqual(kinds(['README.md', 'docs/guide.mdx', 'LICENSE', 'CHANGELOG.md']), ['docs', 'docs', 'docs', 'docs']);
    assert.deepEqual(kinds(['src/app/globals.css', 'a.module.scss']), ['styles', 'styles']);
    assert.deepEqual(kinds(['package-lock.json', 'web/yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock', 'go.sum']), ['lockfile', 'lockfile', 'lockfile', 'lockfile', 'lockfile']);
    assert.deepEqual(kinds(['vendor/lib/x.go', 'dist/app.js', 'src/api.generated.ts', 'app.min.js', 'x/__generated__/q.ts', 'proto/a.pb.go']), ['vendored', 'vendored', 'vendored', 'vendored', 'vendored', 'vendored']);
    assert.deepEqual(kinds(['public/logo.png', 'fonts/a.woff2']), ['asset', 'asset']);
    assert.deepEqual(kinds(['.gitignore', '.editorconfig', '.prettierrc.json', '.vscode/settings.json']), ['settings', 'settings', 'settings', 'settings']);
    // Things that look like settings or text but change what runs.
    assert.deepEqual(kinds(['package.json', 'tsconfig.json', 'Dockerfile', 'requirements.txt', 'eslint.config.js', 'src/lib/accounts.ts', 'docs/build.ts', 'build/release.js', 'public/icon.svg']), [null, null, null, null, null, null, null, null, null]);
  });

  it('names the source a test is about only when the test name says so', () => {
    assert.equal(testedStem('src/lib/accounts.test.ts'), 'src/lib/accounts');
    assert.equal(testedStem('src/lib/csv.accounts.test.ts'), 'src/lib/csv');
    assert.equal(testedStem('src/ui/__tests__/Form.spec.tsx'), 'src/ui/Form');
    assert.equal(testedStem('pkg/money_test.go'), 'pkg/money');
    assert.equal(testedStem('pkg/test_money.py'), 'pkg/money');
    assert.equal(testedStem('money.test.js'), 'money');
    assert.equal(testedStem('test/helpers.ts'), null);
  });

  it('puts tests, docs, styles, lockfiles and pure renames in mechanical, each with its reason', () => {
    assert.deepEqual([groupOf(f('src/lib/accounts.test.ts')).group, groupOf(f('src/lib/accounts.test.ts')).reason], ['mechanical', 'Test']);
    assert.equal(groupOf(f('docs/user-guide.md')).reason, 'Documentation');
    assert.equal(groupOf(f('src/app/globals.css')).reason, 'Styles');
    assert.equal(groupOf(f('package-lock.json')).group, 'mechanical');
    assert.deepEqual([groupOf(f('src/now.ts', 'renamed', 0, 0, 'src/was.ts')).group, groupOf(f('src/now.ts', 'renamed', 0, 0, 'src/was.ts')).reason], ['mechanical', 'Renamed, nothing else changed']);
    // A rename that also changes lines is read like any other source file.
    assert.equal(groupOf(f('src/now.ts', 'renamed', 3, 1, 'src/was.ts'), { tests: null }).group, 'read');
  });

  it('covers a source file only when a locked test named after it failed before and passes now', () => {
    const covered = groupOf(f('src/lib/accounts.ts', 'added'));
    assert.deepEqual([covered.group, covered.reason], ['covered', 'accounts.test.ts was written first: it failed before this change and passes now']);
    assert.equal(groupOf(f('src/lib/csv.ts')).group, 'covered');
    assert.equal(groupOf(f('src/ui/Form.tsx')).group, 'covered');
    // Same name in another folder, or no test of that name: not covered.
    assert.equal(groupOf(f('src/other/accounts.ts')).group, 'read');
    assert.equal(groupOf(f('src/lib/budget.ts')).group, 'read');
    assert.equal(groupOf(f('src/lib/budget.ts')).reason, 'Changed code that no test written first is named after');
    // The tests did not fail first, or do not pass on this commit, or there were none: nothing is covered.
    assert.equal(groupOf(f('src/lib/accounts.ts'), { tests: { ...tests, failedBefore: false } }).group, 'read');
    assert.equal(groupOf(f('src/lib/accounts.ts'), { tests: { ...tests, passNow: false } }).group, 'read');
    assert.deepEqual([groupOf(f('src/lib/accounts.ts', 'added'), { tests: null }).group, groupOf(f('src/lib/accounts.ts', 'added'), { tests: null }).reason], ['read', 'New code']);
  });

  it('always reads what the reviewers flagged, what set off a tripwire, and what agents take orders from', () => {
    const flagged = groupOf(f('src/lib/accounts.ts'), { findings: [{ file: 'src/lib/accounts.ts', severity: 'minor', debate: 'agreed' }, { file: 'src/lib/accounts.ts', severity: 'blocking' }] });
    assert.deepEqual([flagged.group, flagged.reason, flagged.findings], ['read', 'The reviewers found 2 problems here', 2]);
    const test = groupOf(f('src/lib/accounts.test.ts'), { findings: [{ file: 'src/lib/accounts.test.ts', severity: 'minor' }] });
    assert.deepEqual([test.group, test.reason], ['read', 'The reviewers found a problem in this test']);
    // A minor finding the challenger rated lower is settled: it does not pull the file out of its group.
    assert.equal(groupOf(f('src/lib/accounts.ts'), { findings: [{ file: 'src/lib/accounts.ts', severity: 'minor', debate: 'downgraded' }] }).group, 'covered');
    assert.deepEqual([groupOf(f('docs/api.md'), { tripwires: ['secrets:docs/api.md'] }).group, groupOf(f('docs/api.md'), { tripwires: ['secrets:docs/api.md'] }).reason], ['read', 'Set off your rule secrets']);
    for (const p of ['MASNA.md', 'AGENTS.md', '.masna/policy.yml', '.github/workflows/ci.yml', 'custom/policy.yml']) assert.equal(groupOf(f(p), { instructions: ['custom/policy.yml'] }).group, 'read', p);
    assert.equal(groupOf(f('.github/PULL_REQUEST_TEMPLATE.md')).group, 'mechanical');
    assert.deepEqual([groupOf(f('src/lib/old.test.ts', 'removed')).group, groupOf(f('src/lib/old.test.ts', 'removed')).reason], ['read', 'A test was removed']);
    assert.equal(groupOf(f('src/lib/accounts.ts', 'removed')).reason, 'Removed');
  });

  it('counts files and lines per group, and orders the reading list with the flagged files first', () => {
    const r = splitReading({
      files: [f('README.md', 'modified', 5, 5), f('src/a.ts', 'added', 100, 0), f('src/lib/accounts.ts', 'modified', 30, 10), f('src/b.ts', 'modified', 7, 3), f('src/c.ts', 'modified', 1, 1), f('src/d.ts', 'modified', 2, 0)],
      tests,
      findings: [{ file: 'src/b.ts', severity: 'minor' }, { file: 'src/c.ts', severity: 'minor' }, { file: 'src/c.ts', severity: 'minor' }, { file: 'src/d.ts', severity: 'blocking' }, { severity: 'minor' }],
    });
    assert.deepEqual(r.split, { read: { files: 4, lines: 114 }, covered: { files: 1, lines: 40 }, mechanical: { files: 1, lines: 10 }, total: { files: 6, lines: 164 } });
    assert.deepEqual(r.toRead, ['src/d.ts', 'src/c.ts', 'src/b.ts', 'src/a.ts']);
    assert.deepEqual(r.files.map((x) => x.path), ['README.md', 'src/a.ts', 'src/lib/accounts.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts']);
    assert.deepEqual(splitReading({ files: [] }).split.total, { files: 0, lines: 0 });
  });

  it('reads the tests written first from the lock record and the proof', () => {
    const state: any = { phase: 'locked', files: { 'a.test.ts': 'h' }, hidden: { 'b.test.ts': 'h' }, red: 'failed', cases: [], restored: [], yours: [] };
    const proof: any = { commit: 'abc', receipt: { ok: true } };
    assert.deepEqual(testsForReading(state, proof, 'abc'), { locked: ['a.test.ts', 'b.test.ts'], failedBefore: true, passNow: true });
    assert.equal(testsForReading(state, proof, 'other')!.passNow, false);
    assert.equal(testsForReading(state, { ...proof, receipt: { ok: false } }, 'abc')!.passNow, false);
    assert.equal(testsForReading(state, null, 'abc')!.passNow, false);
    assert.equal(testsForReading({ ...state, red: 'unverified' }, proof, 'abc')!.failedBefore, false);
    assert.equal(testsForReading({ ...state, phase: 'written' }, proof, 'abc'), null);
    assert.equal(testsForReading({ ...state, files: {}, hidden: {} }, proof, 'abc'), null);
    assert.equal(testsForReading(null, proof, 'abc'), null);
  });

  it('uses the key the pipeline keeps locked tests under', () => {
    const src = fs.readFileSync(new URL('../src/tasks/pipeline.ts', import.meta.url), 'utf8');
    assert.ok(src.includes('getCursor(`test_lock:${taskId}`)'));
    assert.equal(testLockKey(7), 'test_lock:7');
  });
});

describe('the diff API', () => {
  let ledger: Ledger;
  let store: TaskStore;
  let host: FakeHost;
  let service: FactoryService;
  let deps: ApiDeps;
  let asked = 0;
  const servers: Server[] = [];
  after(() => servers.forEach((s) => s.close()));

  const FILES = [f('src/lib/money.ts', 'modified', 3, 2), f('src/lib/new.ts', 'added', 2, 0), f('src/old.ts', 'removed', 0, 1), f('src/now.ts', 'renamed', 0, 0, 'src/was.ts'), f('src/c d.ts', 'renamed', 1, 1, 'src/a b.ts'), f('public/logo.png', 'added', 0, 0), f('docs/naïve.md', 'modified', 1, 1)];
  const decide = async (n: number, head: string, files: ChangedFile[] = FILES, tripwires: string[] = []) => {
    await ledger.recordDecision({
      project: 'web', prNumber: n, headSha: head, baseSha: 'b', policyHash: 'p', policySource: 's', mode: 'observe',
      deterministicTier: 'low', finalTier: 'low', verdict: 'needs_human', reasons: [], tripwires, llm: null,
      facts: prFacts(files, { number: n, headSha: head, url: `https://github.com/acme/web/pull/${n}` }),
    } as any);
  };
  const taskWithPr = async (n: number, findings: unknown[] = []) => {
    const t = await store.create({ project: 'web', source: 'dashboard', title: 'T', body: 'b' });
    await store.transition(t.id, ['new'], 'pr_open', { prNumber: n, prUrl: `https://github.com/acme/web/pull/${n}`, findings } as any, { type: 't' });
    return t.id;
  };

  beforeEach(async () => {
    ledger = await Ledger.open(new SqliteDb(':memory:'));
    store = new TaskStore(ledger);
    host = new FakeHost();
    asked = 0;
    const real = host.getDiff.bind(host);
    host.getDiff = async (n, max) => {
      asked++;
      return real(n, max);
    };
    const cfg: FactoryConfig = { home: fs.mkdtempSync(path.join(os.tmpdir(), 'diff-')), deployment: 'individual', projects: [project('web', { pipeline: true })] };
    service = new FactoryService(cfg, ledger, { hostFor: () => host, log: () => {}, tasks: { store, pipeline: { approversFor: async () => null, testView: async () => null } as any, trackerFor: () => null } });
    deps = { service, spend: new SpendStore(ledger.db) };
  });

  it('gives a judged pull request its files with their lines and groups', async () => {
    host.diffs.set(5, DIFF);
    await decide(5, 'head5');
    const v = (await prDiff(deps, 'web', 5))!;
    assert.deepEqual([v.project, v.repo, v.pr, v.taskId, v.headSha, v.url, v.error, v.capped, v.testsFirst], ['web', 'acme/web', 5, null, 'head5', 'https://github.com/acme/web/pull/5', undefined, undefined, false]);
    assert.deepEqual(v.files.map((x) => [x.path, x.status, x.group, x.missing ?? null, x.hunks.length]), [
      ['src/lib/money.ts', 'modified', 'read', null, 2],
      ['src/lib/new.ts', 'added', 'read', null, 1],
      ['src/old.ts', 'removed', 'read', null, 1],
      ['src/now.ts', 'renamed', 'mechanical', null, 0],
      ['src/c d.ts', 'renamed', 'read', null, 1],
      ['public/logo.png', 'added', 'mechanical', 'binary', 0],
      ['docs/naïve.md', 'modified', 'mechanical', null, 1],
    ]);
    assert.equal(v.files[3].previousPath, 'src/was.ts');
    assert.deepEqual(v.split.total, { files: 7, lines: 12 });
    assert.deepEqual(v.toRead, ['src/lib/money.ts', 'src/lib/new.ts', 'src/old.ts', 'src/c d.ts']);
  });

  it('gives each file the risk level the policy rules put on it, and says why', async () => {
    host.files.set('main:.masna/policy.yml', [
      'version: 1',
      'default_tier: high',
      'rules:',
      '  - { name: docs, paths: ["**/*.md"], tier: low }',
      '  - { name: app, paths: ["src/**"], tier: medium }',
      'tripwires:',
      '  - { name: money, paths: ["**/billing/**"], reason: money paths }',
    ].join('\n'));
    await decide(11, 'head11', [f('src/billing/pay.ts'), f('src/list.ts'), f('README.md'), f('scripts/run.sh'), f('src/a.ts')], ['test-weakening:src/a.ts']);
    const v = (await prDiff(deps, 'web', 11))!;
    assert.deepEqual(v.files.map((x) => [x.path, x.risk?.level, x.risk?.noRule ?? false, x.risk?.why]), [
      ['src/billing/pay.ts', 'high', false, 'Tripwire money: money paths'],
      ['src/list.ts', 'medium', false, 'Rule app'],
      ['README.md', 'low', false, 'Rule docs'],
      ['scripts/run.sh', 'high', true, 'No rule covers it, so it counts as high'],
      ['src/a.ts', 'high', false, 'Tripwire test-weakening: disables or narrows tests / type checks'],
    ]);
  });

  it('counts on a file only what is still open: one set aside is not counted', async () => {
    await decide(7, 'head7', [f('src/ui/Form.tsx', 'modified', 5, 5)]);
    const findings = [{ severity: 'blocking', file: 'src/ui/Form.tsx', message: 'keep' }, { severity: 'blocking', file: 'src/ui/Form.tsx', message: 'noise' }];
    const id = await taskWithPr(7, findings);
    const count = async () => (await taskDiff(deps, id))!.files[0].findings;
    assert.equal(await count(), 2);
    await store.setCursor(dismissedKey(id), JSON.stringify([{ key: findingKey(findings[1]), by: 'me', at: '2026-01-01T00:00:00.000Z', message: 'noise' }]));
    assert.equal(await count(), 1);
  });

  it('does not know a pull request the gate never judged, or another project', async () => {
    assert.equal(await prDiff(deps, 'web', 99), null);
    assert.equal(await prDiff(deps, 'nope', 5), null);
    assert.equal(await taskDiff(deps, 99), null);
    const noPr = await store.create({ project: 'web', source: 'dashboard', title: 'T', body: 'b' });
    assert.equal(await taskDiff(deps, noPr.id), null);
  });

  it('before the pull request, gives the copy saved for review, and every line of a file on asking', async () => {
    const t = await store.create({ project: 'web', source: 'dashboard', title: 'T', body: 'b' });
    const patch = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -2 +2 @@\n-two\n+TWO\n';
    const full = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n';
    await store.setCursor(diffSnapshotKey(t.id), JSON.stringify(snapshotOf(patch, full, '2026-12-29T10:00:00.000Z')));
    const v = (await taskDiff(deps, t.id))!;
    assert.deepEqual([v.pr, v.url, v.unpushed, v.files.map((x) => x.path), v.files[0].hunks.length], [null, null, '2026-12-29T10:00:00.000Z', ['a.ts'], 1]);
    assert.equal(asked, 0);
    assert.deepEqual(await taskFileLines(deps, t.id, 'a.ts'), { lines: ['one', 'TWO', 'three'] });
    assert.equal(await taskFileLines(deps, t.id, '../etc/passwd'), null);
  });

  it('for a task, flags the files its reviewers named and covers what its locked tests prove', async () => {
    const files = [f('src/lib/accounts.ts', 'added', 20, 0), f('src/lib/accounts.test.ts', 'added', 40, 0), f('src/ui/Form.tsx', 'modified', 5, 5)];
    await decide(6, 'head6', files);
    const id = await taskWithPr(6, [{ severity: 'minor', file: 'src/ui/Form.tsx', lines: [3, 4], message: 'm', debate: 'agreed' }]);
    await store.setCursor(testLockKey(id), JSON.stringify({ phase: 'locked', files: { 'src/lib/accounts.test.ts': 'h' }, hidden: {}, red: 'failed' }));
    await new ProofStore(ledger.db).save({ taskId: id, commit: 'head6', receipt: { ok: true } as any, checklist: null, hasSteps: false, deviations: [], screenshots: null, createdAt: new Date().toISOString() });
    const v = (await taskDiff(deps, id))!;
    assert.deepEqual([v.taskId, v.pr, v.testsFirst], [id, 6, true]);
    assert.deepEqual(v.files.map((x) => [x.path, x.group, x.findings]), [['src/lib/accounts.ts', 'covered', 0], ['src/lib/accounts.test.ts', 'mechanical', 0], ['src/ui/Form.tsx', 'read', 1]]);
    assert.deepEqual(v.split, { read: { files: 1, lines: 10 }, covered: { files: 1, lines: 20 }, mechanical: { files: 1, lines: 40 }, total: { files: 3, lines: 70 } });
    // The pull request's own address gives the same answer, with the task named.
    assert.deepEqual((await prDiff(deps, 'web', 6))!.split, v.split);
    // The tasks list says the same numbers without asking GitHub again.
    const before = asked;
    const row = (await taskRows(deps)).find((r) => r.id === id)!;
    assert.deepEqual(row.read, { lines: 10, covered: 20, total: 70 });
    assert.equal(asked, before);
    // A new push that the proof did not run on: nothing is covered any more.
    await decide(6, 'head6b', files);
    assert.equal((await taskDiff(deps, id))!.split.covered.files, 0);
  });

  it('a task whose pull request is not judged yet still gets the diff from GitHub', async () => {
    host.diffs.set(8, DIFF);
    const id = await taskWithPr(8);
    const v = (await taskDiff(deps, id))!;
    assert.deepEqual([v.headSha, v.files.length, v.files[0].hunks.length, v.error], [null, 7, 2, undefined]);
    assert.equal((await taskRows(deps)).find((r) => r.id === id)!.read, undefined);
  });

  it('when GitHub cannot be reached, still lists the recorded files in their groups and says so', async () => {
    await decide(5, 'head5');
    host.getDiff = async () => {
      asked++;
      throw new Error('GitHub 502 fetching diff for #5');
    };
    const v = (await prDiff(deps, 'web', 5))!;
    assert.equal(v.error, 'unreachable');
    assert.deepEqual(v.files.map((x) => [x.path, x.missing, x.hunks.length, x.additions]).slice(0, 2), [['src/lib/money.ts', 'not_read', 0, 3], ['src/lib/new.ts', 'not_read', 0, 2]]);
    assert.deepEqual(v.split.total, { files: 7, lines: 12 });
    host.getDiff = async () => {
      throw new Error('GitHub 406 fetching diff for #5');
    };
    await decide(7, 'head7');
    assert.equal((await prDiff(deps, 'web', 7))!.error, 'too_large');
  });

  it('asks GitHub once per commit, again for a new commit, and again soon after a failure', async () => {
    host.diffs.set(5, DIFF);
    await decide(5, 'head5');
    await prDiff(deps, 'web', 5);
    await prDiff(deps, 'web', 5);
    assert.equal(asked, 1);
    await decide(5, 'head5b');
    await prDiff(deps, 'web', 5);
    assert.equal(asked, 2);

    const p = service.project('web')!;
    const working = host.getDiff;
    host.getDiff = async () => {
      asked++;
      throw new Error('fetch failed');
    };
    const t0 = 1_000_000;
    assert.deepEqual(await readDiff(service, p, 9, 'head9', t0), { ok: false, error: 'unreachable' });
    await readDiff(service, p, 9, 'head9', t0 + 10_000);
    assert.equal(asked, 3);
    host.getDiff = working;
    host.diffs.set(9, DIFF);
    assert.equal((await readDiff(service, p, 9, 'head9', t0 + 31_000)).ok, true);
    assert.equal(asked, 4);
    // A good read for a commit is kept well past that.
    await readDiff(service, p, 9, 'head9', t0 + 20 * 60_000);
    assert.equal(asked, 4);
  });

  it('answers "unreachable" when GitHub hangs, and uses the read once it lands', async () => {
    let land!: (v: { diff: string; truncated: boolean }) => void;
    host.getDiff = () => new Promise((resolve) => (land = resolve));
    const p = service.project('web')!;
    assert.deepEqual(await readDiff(service, p, 5, 'h', 1000, 5), { ok: false, error: 'unreachable' });
    land({ diff: DIFF, truncated: false });
    assert.equal((await readDiff(service, p, 5, 'h', 2000, 5)).ok, true);
  });

  it('names the files a cut diff did not reach, from the gate record, as too large', async () => {
    await decide(5, 'head5');
    host.getDiff = async (_n, max) => {
      assert.equal(max, MAX_DIFF_BYTES);
      return { diff: DIFF.slice(0, DIFF.indexOf('diff --git a/src/old.ts') - 10), truncated: true };
    };
    const v = (await prDiff(deps, 'web', 5))!;
    assert.equal(v.capped, true);
    assert.deepEqual(v.files.map((x) => [x.path, x.missing ?? null, x.hunks.length, x.additions]), [
      ['src/lib/money.ts', null, 2, 3],
      ['src/lib/new.ts', 'too_large', 0, 2],
      ['src/old.ts', 'too_large', 0, 0],
      ['src/now.ts', 'too_large', 0, 0],
      ['src/c d.ts', 'too_large', 0, 1],
      ['public/logo.png', 'too_large', 0, 0],
      ['docs/naïve.md', 'too_large', 0, 1],
    ]);
  });

  it('is served at /api/tasks/:n/diff and /api/projects/:id/prs/:n/diff, behind the sign-in', async () => {
    host.diffs.set(5, DIFF);
    await decide(5, 'head5');
    const id = await taskWithPr(5);
    const listen = async (s: Server) => {
      await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
      servers.push(s);
      return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    };
    const open = await listen(createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service, dbKind: 'sqlite', actor: 'me@example.com' }));
    const locked = await listen(createServer({ host: '127.0.0.1', port: 0, pollSeconds: 0, service, dbKind: 'sqlite', dashboardPassword: 'pw' }));
    const viaTask = await fetch(`${open}/api/tasks/${id}/diff`);
    assert.equal(viaTask.status, 200);
    const body = (await viaTask.json()) as any;
    assert.deepEqual([body.pr, body.taskId, body.files.length, body.files[0].hunks[0].lines[1].kind], [5, id, 7, 'del']);
    const viaPr = await fetch(`${open}/api/projects/web/prs/5/diff`);
    assert.equal(((await viaPr.json()) as any).files.length, 7);
    for (const p of ['/api/tasks/999/diff', '/api/projects/web/prs/999/diff', '/api/projects/nope/prs/5/diff']) assert.equal((await fetch(open + p)).status, 404, p);
    for (const p of [`/api/tasks/${id}/diff`, '/api/projects/web/prs/5/diff']) assert.equal((await fetch(locked + p)).status, 401, p);
    // Reading only: the address takes no POST.
    const post = await fetch(`${open}/api/tasks/${id}/diff`, { method: 'POST', headers: { 'content-type': 'application/json', origin: open }, body: '{}' });
    assert.ok(post.status === 403 || post.status === 404, String(post.status));
  });
});
