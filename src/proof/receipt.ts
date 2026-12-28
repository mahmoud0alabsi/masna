// Proof of work, part 1: what the test run proves. Pure parsing; no I/O.

export type TestCounts = { passed: number; failed: number; skipped: number };

const TEST_FILE = /(^|\/)(test|tests|__tests__|spec)\/|\.(test|spec)\.[a-z]+$|_test\.go$|(^|\/)test_[^/]+\.py$|_spec\.rb$/;

/** Whether a repository path is a test file (by the usual naming conventions). */
export const isTestFile = (path: string): boolean => TEST_FILE.test(path);

const num = (s: string | undefined) => (s ? Number(s) : 0);

/**
 * Each matcher finds summaries in the output; the last summary in the output wins.
 * The output is whatever a repo's tests print, so no pattern may have two ways to read the same text
 * (that takes exponential time): lists spell out their separator, and indentation is [ \t]*, not \s*,
 * which would run over every following blank line.
 */
const MATCHERS: { re: RegExp; read: (m: RegExpMatchArray) => TestCounts }[] = [
  // node:test
  { re: /ℹ pass (\d+)\s*\nℹ fail (\d+)(?:[\s\S]*?ℹ skipped (\d+))?/g, read: (m) => ({ passed: num(m[1]), failed: num(m[2]), skipped: num(m[3]) }) },
  // Jest: "Tests:  3 failed, 2 skipped, 40 passed, 43 total"
  {
    re: /^Tests:\s+((?:\d+ \w+,\s*)*\d+ total)/gm,
    read: (m) => ({ passed: num(/(\d+) passed/.exec(m[1])?.[1]), failed: num(/(\d+) failed/.exec(m[1])?.[1]), skipped: num(/(\d+) (?:skipped|todo|pending)/.exec(m[1])?.[1]) }),
  },
  // Vitest: "Tests  1 failed | 12 passed (13)"
  {
    re: /^[ \t]*Tests[ \t]+(\d+ \w+(?: \| \d+ \w+)*) \(\d+\)/gm,
    read: (m) => ({ passed: num(/(\d+) passed/.exec(m[1])?.[1]), failed: num(/(\d+) failed/.exec(m[1])?.[1]), skipped: num(/(\d+) skipped/.exec(m[1])?.[1]) }),
  },
  // pytest: "==== 5 passed, 1 failed, 2 skipped in 0.3s ===="
  {
    re: /^=+ (\d+ \w+(?:, \d+ \w+)*) in [\d.]+s/gm,
    read: (m) => ({ passed: num(/(\d+) passed/.exec(m[1])?.[1]), failed: num(/(\d+) (?:failed|error)/.exec(m[1])?.[1]), skipped: num(/(\d+) skipped/.exec(m[1])?.[1]) }),
  },
  // Mocha: "12 passing" / "1 failing" / "2 pending"
  {
    re: /^[ \t]*(\d+) passing \([^)]*\)(?:\s*\n\s*(\d+) pending)?(?:\s*\n\s*(\d+) failing)?/gm,
    read: (m) => ({ passed: num(m[1]), failed: num(m[3]), skipped: num(m[2]) }),
  },
  // RSpec: "20 examples, 2 failures, 1 pending"
  {
    re: /^(\d+) examples?, (\d+) failures?(?:, (\d+) pending)?/gm,
    read: (m) => ({ passed: num(m[1]) - num(m[2]) - num(m[3]), failed: num(m[2]), skipped: num(m[3]) }),
  },
  // PHPUnit
  { re: /^OK \((\d+) tests?/gm, read: (m) => ({ passed: num(m[1]), failed: 0, skipped: 0 }) },
  {
    re: /^Tests: (\d+), Assertions: \d+(?:, Failures: (\d+))?(?:, Errors: (\d+))?(?:, Skipped: (\d+))?/gm,
    read: (m) => ({ passed: num(m[1]) - num(m[2]) - num(m[3]) - num(m[4]), failed: num(m[2]) + num(m[3]), skipped: num(m[4]) }),
  },
];

function goCounts(output: string): TestCounts | null {
  const count = (re: RegExp) => (output.match(re) ?? []).length;
  const pass = count(/^[ \t]*--- PASS:/gm);
  const fail = count(/^[ \t]*--- FAIL:/gm);
  const skip = count(/^[ \t]*--- SKIP:/gm);
  if (pass + fail + skip) return { passed: pass, failed: fail, skipped: skip };
  const okPkgs = count(/^ok \s+\S+\s/gm);
  const failPkgs = count(/^FAIL\t\S+/gm);
  return okPkgs + failPkgs ? { passed: okPkgs, failed: failPkgs, skipped: 0 } : null;
}

/** How a test run's summary starts when nothing ran; the reason follows. */
export const NOTHING_RAN = 'No tests ran: ';

/** What test runners print when they ran no test at all. */
const NO_TESTS = [
  /^NO TESTS RAN/m, /^Ran 0 tests in /m, /\bno tests ran in /, /^collected 0 items/m, /^No tests found\b/m, /^No test files found\b/m,
  /^(?:ℹ|#) tests 0$/m, /^\s*0 passing\b/m, /^No tests executed!/m, /^\?\s+\S+\s+\[no test files\]/m, /^running 0 tests?$/m,
];
/** A sign that something did run, for output whose last total is zero: several packages or runners report one after another. */
const SOME_TESTS = [/^Ran [1-9]\d* tests? in /m, /^running [1-9]\d* tests?$/m, /^ok\s+\S+\s/m, /^\s*[1-9]\d* passing\b/m];

/**
 * Why a test command that succeeded tested nothing, or null when it did, or when its output does not say.
 * A command can say so itself with a line `MASNA_SKIP: reason`.
 */
export function nothingRan(output: string): string | null {
  const text = stripAnsi(output);
  const said = /^MASNA_SKIP:[ \t]*(.*)$/m.exec(text);
  if (said) return said[1].trim().slice(0, 200) || 'the test command said to skip';
  const counts = parseTestCounts(text);
  if (counts && counts.passed + counts.failed > 0) return null;
  if (SOME_TESTS.some((re) => re.test(text))) return null;
  if (counts?.skipped) return 'every test was skipped';
  return counts || NO_TESTS.some((re) => re.test(text)) ? 'the command ran no tests' : null;
}

/** Terminal colour, cursor and hyperlink codes removed: test runners print them even without a TTY. */
export function stripAnsi(text: string): string {
  return text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-?]*[ -\/]*[@-~]/g, '');
}

/** Pass/fail/skip counts from common test runners' output, or null when no format is recognised. */
export function parseTestCounts(raw: string): TestCounts | null {
  const output = stripAnsi(raw);
  let best: { at: number; counts: TestCounts } | null = null;
  for (const { re, read } of MATCHERS) {
    for (const m of output.matchAll(re)) if (!best || m.index! >= best.at) best = { at: m.index!, counts: read(m) };
  }
  return best?.counts ?? goCounts(output);
}

const NAME_RES = [/\b(?:it|test|describe)(?:\.\w+)?\(\s*(['"`])((?:\\.|(?!\1).)+)\1/g, /\bdef (test_\w+)/g, /\bfunc (Test\w+)/g];

/** Every test name written in a piece of test code. */
export function testNames(text: string): string[] {
  const out: string[] = [];
  for (const re of NAME_RES) for (const m of text.matchAll(re)) out.push(m[2] ?? m[1]);
  return out;
}

/** Test files this patch touches, and the test names on its added lines in those files. */
export interface TestFileNames {
  file: string;
  /** Names under the describe block they were written in; `suite` is null when the patch does not show it. */
  groups: { suite: string | null; names: string[] }[];
}

const SUITE_RE = /\bdescribe(?:\.\w+)?\(\s*(['"`])((?:\\.|(?!\1).)+)\1/;

export function changedTests(patch: string): { files: string[]; names: string[]; byFile: TestFileNames[] } {
  const files: string[] = [];
  const names: string[] = [];
  const byFile: TestFileNames[] = [];
  let current: string | null = null;
  let suite: string | null = null;
  for (const line of patch.split('\n')) {
    const head = /^\+\+\+ b\/(.+)$/.exec(line);
    if (head) {
      current = isTestFile(head[1]) ? head[1] : null;
      if (current && !files.includes(current)) files.push(current);
      suite = null;
      continue;
    }
    if (line.startsWith('diff --git ')) current = null;
    // A new hunk is somewhere else in the file: the suite seen before says nothing about it.
    if (line.startsWith('@@')) suite = null;
    if (!current || line.startsWith('-')) continue;
    const opened = SUITE_RE.exec(line.slice(1))?.[2];
    if (opened) suite = opened;
    if (!line.startsWith('+')) continue;
    for (const name of testNames(line)) {
      names.push(name);
      if (name === opened) continue;
      let entry = byFile.find((f) => f.file === current);
      if (!entry) byFile.push((entry = { file: current, groups: [] }));
      let group = entry.groups.find((g) => g.suite === suite);
      if (!group) entry.groups.push((group = { suite, names: [] }));
      if (!group.names.includes(name)) group.names.push(name);
    }
  }
  return { files, names: [...new Set(names)], byFile };
}
