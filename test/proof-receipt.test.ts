import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { changedTests, isTestFile, parseTestCounts, stripAnsi } from '../src/proof/receipt.ts';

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
    assert.deepEqual(changedTests(patch), { files: ['test/export.test.ts', 'tests/test_csv.py'], names: ['export', 'exports savings history as CSV', 'test_escapes_commas'] });
  });

  it('knows test files', () => {
    for (const f of ['test/a.ts', 'src/__tests__/b.js', 'a.spec.tsx', 'pkg/x_test.go', 'tests/test_a.py', 'spec/models/u_spec.rb']) assert.ok(isTestFile(f), f);
    for (const f of ['src/a.ts', 'testing.md', 'src/contest.ts']) assert.ok(!isTestFile(f), f);
  });
});
