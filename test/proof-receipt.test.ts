import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { changedTests, isTestFile, nothingRan, parseTestCounts, stripAnsi } from '../src/proof/receipt.ts';

describe('proof: test counts', () => {
  const cases: [string, string, ReturnType<typeof parseTestCounts>][] = [
    ['node:test', 'ℹ tests 144\nℹ pass 142\nℹ fail 0\nℹ skipped 2', { passed: 142, failed: 0, skipped: 2 }],
    ['jest', 'Tests:       3 failed, 40 passed, 43 total', { passed: 40, failed: 3, skipped: 0 }],
    ['vitest', ' Test Files  2 passed (2)\n      Tests  12 passed (12)', { passed: 12, failed: 0, skipped: 0 }],
    ['pytest', '==== 5 passed, 1 failed, 2 skipped in 0.3s ====', { passed: 5, failed: 1, skipped: 2 }],
    ['go', '--- PASS: TestA (0.00s)\n--- PASS: TestB (0.00s)\n--- FAIL: TestC (0.00s)\nFAIL', { passed: 2, failed: 1, skipped: 0 }],
    ['go packages', 'ok  \tpkg/a\t0.1s\nok  \tpkg/b\t0.2s\nFAIL\tpkg/c\t0.1s', { passed: 2, failed: 1, skipped: 0 }],
    ['mocha', '  12 passing (40ms)\n  1 failing', { passed: 12, failed: 1, skipped: 0 }],
    ['rspec', '20 examples, 2 failures, 1 pending', { passed: 17, failed: 2, skipped: 1 }],
    ['phpunit', 'OK (9 tests, 20 assertions)', { passed: 9, failed: 0, skipped: 0 }],
    ['vitest in colour', ' \x1b[2m Test Files \x1b[22m \x1b[1m\x1b[32m5 passed\x1b[39m\x1b[22m\x1b[90m (5)\x1b[39m\n\x1b[2m      Tests \x1b[22m \x1b[1m\x1b[32m28 passed\x1b[39m\x1b[22m\x1b[90m (28)\x1b[39m', { passed: 28, failed: 0, skipped: 0 }],
    ['unknown', 'done', null],
    ['last summary wins', '==== 1 passed in 0.1s ====\n...\nTests:       0 failed, 7 passed, 7 total', { passed: 7, failed: 0, skipped: 0 }],
  ];
  for (const [name, out, want] of cases) it(name, () => assert.deepEqual(parseTestCounts(out), want));

  it('reads several counts, separated the way each runner does', () => {
    assert.deepEqual(parseTestCounts('      Tests  1 failed | 12 passed | 2 skipped (15)'), { passed: 12, failed: 1, skipped: 2 });
    assert.deepEqual(parseTestCounts('=== 1 failed, 4 passed, 3 warnings in 65.30s (0:01:05) ==='), { passed: 4, failed: 1, skipped: 0 });
  });

  // Test output is whatever the repo's tests print. Each of these used to take seconds to hours, with
  // the whole factory waiting. Small enough that the old patterns fail this test instead of hanging it.
  for (const [name, out] of [
    ['a near-miss Vitest line', `Tests ${'1 11'.repeat(27)}!`],
    ['a near-miss pytest line', `= ${'1 11'.repeat(27)}!`],
    ['many blank lines', `${'\n'.repeat(60_000)}done`],
  ]) {
    it(`stays fast on ${name}`, () => {
      const start = performance.now();
      assert.equal(parseTestCounts(out), null);
      const ms = performance.now() - start;
      assert.ok(ms < 500, `took ${Math.round(ms)}ms`);
    });
  }

  it('strips terminal colour and cursor codes, keeping the text', () => {
    assert.equal(stripAnsi('\x1b[1m\x1b[32m✓\x1b[39m ok \x1b[2K\x1b]8;;http://x\x07link\x1b]8;;\x07'), '✓ ok link');
    assert.equal(stripAnsi('plain'), 'plain');
  });
});

describe('proof: changed tests', () => {
  it('lists test files and the test names added in them only', () => {
    const patch = [
      'diff --git a/test/export.test.ts b/test/export.test.ts',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/test/export.test.ts',
      '@@ -0,0 +1,3 @@',
      "+describe('export', () => {",
      "+  it('exports savings history as CSV', () => {});",
      '+});',
      'diff --git a/tests/test_csv.py b/tests/test_csv.py',
      '--- a/tests/test_csv.py',
      '+++ b/tests/test_csv.py',
      '@@ -1,1 +1,2 @@',
      ' import x',
      '+def test_escapes_commas():',
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,1 +1,2 @@',
      "+  it('not a test file', () => {});",
    ].join('\n');
    const found = changedTests(patch);
    assert.deepEqual(found.files, ['test/export.test.ts', 'tests/test_csv.py']);
    assert.deepEqual(found.names, ['export', 'exports savings history as CSV', 'test_escapes_commas']);
    assert.deepEqual(found.byFile, [
      { file: 'test/export.test.ts', groups: [{ suite: 'export', names: ['exports savings history as CSV'] }] },
      { file: 'tests/test_csv.py', groups: [{ suite: null, names: ['test_escapes_commas'] }] },
    ]);
  });

  it('takes the suite from a describe line that was there already, but not across hunks', () => {
    const patch = [
      'diff --git a/test/a.test.ts b/test/a.test.ts',
      '--- a/test/a.test.ts',
      '+++ b/test/a.test.ts',
      '@@ -1,2 +1,3 @@',
      " describe('adds', () => {",
      "+  it('two numbers', () => {});",
      '@@ -40,1 +41,2 @@',
      "+  it('elsewhere', () => {});",
    ].join('\n');
    assert.deepEqual(changedTests(patch).byFile, [{ file: 'test/a.test.ts', groups: [{ suite: 'adds', names: ['two numbers'] }, { suite: null, names: ['elsewhere'] }] }]);
  });

  it('knows test files', () => {
    for (const f of ['test/a.ts', 'src/__tests__/b.js', 'a.spec.tsx', 'pkg/x_test.go', 'tests/test_a.py', 'spec/models/u_spec.rb']) assert.ok(isTestFile(f), f);
    for (const f of ['src/a.ts', 'testing.md', 'src/contest.ts']) assert.ok(!isTestFile(f), f);
  });
});

describe('proof: a run in which nothing ran', () => {
  const none = (output: string) => nothingRan(output);
  it('knows what runners say when they ran no test', () => {
    for (const output of [
      'System check identified no issues (0 silenced).\n\nRan 0 tests in 0.000s\n\nOK',
      'Ran 0 tests in 0.000s\n\nNO TESTS RAN',
      'collected 0 items\n\n==== no tests ran in 0.01s ====',
      'No tests found, exiting with code 0',
      'No test files found, exiting with code 0',
      'ℹ tests 0\nℹ pass 0\nℹ fail 0',
      '  0 passing (2ms)',
      'No tests executed!',
      '0 examples, 0 failures',
      '?   \texample.com/pkg\t[no test files]',
      'running 0 tests\n\ntest result: ok. 0 passed; 0 failed',
    ]) assert.equal(none(output), 'the command ran no tests', output);
  });
  it('takes the command\'s own word for it', () => {
    assert.equal(none('MASNA_SKIP: nothing to test until the app exists\n'), 'nothing to test until the app exists');
  });
  it('says so when every test was skipped', () => {
    assert.equal(none('ℹ tests 2\nℹ pass 0\nℹ fail 0\nℹ skipped 2'), 'every test was skipped');
  });
  it('says nothing when tests ran, or when the output does not tell', () => {
    for (const output of [
      'Ran 12 tests in 0.4s\n\nOK', 'all good', '',
      'ok  \tpkg/a\t0.1s\n?   \tpkg/b\t[no test files]',
      'running 0 tests\n\nrunning 3 tests\ntest a ... ok',
      'Ran 0 tests in 0.000s\n\nRan 4 tests in 0.1s\n\nOK',
      '  10 passing (2s)',
    ]) assert.equal(none(output), null, output);
  });
});
