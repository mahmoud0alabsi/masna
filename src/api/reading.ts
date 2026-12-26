// What to read: each changed file of a pull request goes into one of three groups, so the person
// reads only what needs a person. Mechanical files (tests, docs, styles, lockfiles, generated
// code, pure renames) can be skimmed. Covered files are source files whose behaviour a test
// written first proves: the test failed on the old code and passes on the new. Everything else is
// to read, the files the reviewers flagged first. Pure: it decides from recorded facts only (the
// gate's file list, the task's findings, the locked tests and the last test run), never from the
// diff itself, so the Inbox can show the same numbers without fetching a diff.

import { MEMORY_FILE, POLICY_PATH, RULES_FILE } from '../names.ts';
import { isTestFile } from '../proof/receipt.ts';
import type { ReadGroup, ReadSplit } from './types.ts';

export interface ReadingFile {
  path: string;
  previousPath?: string;
  /** added, modified, removed or renamed. */
  status: string;
  additions: number;
  deletions: number;
}

export interface ReadingInput {
  files: ReadingFile[];
  /** The reviewers' findings on the task, when a task opened the pull request. */
  findings?: { file?: string; severity: string; debate?: string }[];
  /** The gate's tripwires that fired, each as "name:path". */
  tripwires?: string[];
  /** The tests written before the code, when the task had that step. */
  tests?: {
    /** Test files locked before the build, hidden ones included. */
    locked: string[];
    /** They failed on the old code, as they should. */
    failedBefore: boolean;
    /** The last recorded test run passed, on the commit the pull request is at. */
    passNow: boolean;
  } | null;
  /** Files that tell agents or the gate what to do, beside the well-known ones: the project's policy file. */
  instructions?: string[];
}

export interface ReadingFileResult {
  path: string;
  group: ReadGroup;
  /** One line saying why it is in its group. */
  reason: string;
  /** Findings still standing on this file. */
  findings: number;
  lines: number;
}

/**
 * The path rules for mechanical files, in the order they are tried. This list is the whole rule:
 * a path no entry matches is never mechanical by its name.
 */
export const MECHANICAL_RULES: { kind: string; reason: string; test: RegExp }[] = [
  { kind: 'lockfile', reason: 'Lockfile, written by the package manager', test: /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|Pipfile\.lock|uv\.lock|Gemfile\.lock|composer\.lock|go\.sum|flake\.lock)$/ },
  { kind: 'vendored', reason: 'Vendored or generated code', test: /(^|\/)(vendor|vendored|third_party|node_modules|dist|generated|__generated__)\/|\.(min\.(js|css)|map)$|\.generated\.[a-z]+$|\.g\.dart$|\.pb\.go$|_pb2(_grpc)?\.py$|\.d\.ts\.map$/ },
  { kind: 'snapshot', reason: 'Test snapshot', test: /(^|\/)__snapshots__\/|\.snap$/ },
  { kind: 'test', reason: 'Test', test: /(^|\/)(e2e|fixtures?|__fixtures__|testdata|__mocks__)\/|(^|\/)conftest\.py$/ },
  { kind: 'docs', reason: 'Documentation', test: /\.(md|mdx|markdown|rst|adoc)$|(^|\/)(LICENSE|LICENCE|NOTICE|AUTHORS|CHANGELOG|CODEOWNERS)(\.[a-z]+)?$/i },
  { kind: 'styles', reason: 'Styles', test: /\.(css|scss|sass|less|styl|pcss)$/ },
  { kind: 'asset', reason: 'Picture or font', test: /\.(png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot)$/i },
  { kind: 'settings', reason: 'Editor or formatting settings', test: /(^|\/)(\.editorconfig|\.prettierrc(\.[a-z]+)?|\.prettierignore|\.eslintignore|\.gitignore|\.gitattributes|\.dockerignore|\.npmignore|\.nvmrc|\.node-version|\.python-version|\.tool-versions)$|(^|\/)(\.vscode|\.idea)\// },
];

/** Markdown and other text that agents or the gate take orders from: never mechanical, whatever its extension. */
const INSTRUCTIONS = new Set([RULES_FILE, MEMORY_FILE, POLICY_PATH, 'AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.cursorrules', '.github/copilot-instructions.md']);
const isInstructions = (path: string, extra: string[]) => INSTRUCTIONS.has(path) || extra.includes(path) || /^\.(github|masna|factory|claude|cursor)\//.test(path) && !/^\.github\/[^/]*\.md$|^\.github\/(ISSUE_TEMPLATE|PULL_REQUEST_TEMPLATE)\//.test(path);

/** The mechanical rule a path falls under, or null. Tests are recognised the way the proof recognises them. */
export function mechanicalRule(path: string): { kind: string; reason: string } | null {
  for (const r of MECHANICAL_RULES) if (r.test.test(path)) return { kind: r.kind, reason: r.reason };
  return isTestFile(path) ? { kind: 'test', reason: 'Test' } : null;
}

const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const dirName = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

/**
 * The source file a test file is named after: `src/lib/accounts.test.ts`, `src/lib/accounts.transfers.test.ts`
 * and `src/lib/__tests__/accounts.test.ts` are all about `src/lib/accounts`; `pkg/test_money.py` and
 * `pkg/money_test.go` about `pkg/money`. Null when the name does not say (a test under a far-off
 * `tests/` folder): the split never guesses.
 */
export function testedStem(testPath: string): string | null {
  const name = baseName(testPath);
  let dir = dirName(testPath);
  if (baseName(dir) === '__tests__') dir = dirName(dir);
  let stem: string | null = null;
  let m: RegExpExecArray | null;
  if ((m = /^([^.]+)(\.[^.]+)*\.(test|spec)\.[a-z]+$/.exec(name))) stem = m[1];
  else if ((m = /^(.+)_test\.go$/.exec(name))) stem = m[1];
  else if ((m = /^test_(.+)\.py$/.exec(name))) stem = m[1];
  else if ((m = /^(.+)_spec\.rb$/.exec(name))) stem = m[1];
  return stem ? (dir ? `${dir}/${stem}` : stem) : null;
}

/** A source path without its extension: what `testedStem` is compared with. */
const sourceStem = (path: string) => {
  const name = baseName(path);
  const dot = name.indexOf('.');
  const dir = dirName(path);
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return dir ? `${dir}/${stem}` : stem;
};

/** Blocking, or not talked down by the challenger: the same rule the Review tab lists findings by. */
const standing = (f: { severity: string; debate?: string }) => f.severity === 'blocking' || f.debate !== 'downgraded';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

/**
 * Splits the files. The rules, first match wins:
 *  1. a file with a standing finding, or one that set off a tripwire, is to read;
 *  2. a file agents or the gate take orders from (MASNA.md, the policy, .github/ workflows) is to read;
 *  3. a removed test is to read (proof went away with it);
 *  4. a renamed file with no changed line, or a path under MECHANICAL_RULES, or a test, is mechanical;
 *  5. a source file is covered when the task's tests were written first and locked, failed on the old
 *     code, pass on the commit the pull request is at, and one of those locked tests is named after
 *     the file (same folder or its __tests__, same first name);
 *  6. everything else is to read.
 * `files` keeps the pull request's order; `toRead` is the order to read the first group in.
 */
export function splitReading(input: ReadingInput): { files: ReadingFileResult[]; split: ReadSplit; toRead: string[] } {
  const found = new Map<string, { n: number; blocking: boolean }>();
  for (const f of input.findings ?? []) {
    if (!f.file || !standing(f)) continue;
    const at = found.get(f.file) ?? { n: 0, blocking: false };
    found.set(f.file, { n: at.n + 1, blocking: at.blocking || f.severity === 'blocking' });
  }
  const tripped = new Map<string, string>();
  for (const t of input.tripwires ?? []) {
    const i = t.indexOf(':');
    if (i > 0) tripped.set(t.slice(i + 1), t.slice(0, i));
  }
  const t = input.tests;
  const proven = new Map<string, string>();
  if (t && t.failedBefore && t.passNow) {
    for (const locked of t.locked) {
      const stem = testedStem(locked);
      if (stem && !proven.has(stem)) proven.set(stem, baseName(locked));
    }
  }

  const files = input.files.map((f): ReadingFileResult => {
    const lines = f.additions + f.deletions;
    const hit = found.get(f.path);
    const out = (group: ReadGroup, reason: string): ReadingFileResult => ({ path: f.path, group, reason, findings: hit?.n ?? 0, lines });
    const rule = mechanicalRule(f.path);
    if (hit) return out('read', rule?.kind === 'test' ? `The reviewers found ${plural(hit.n, 'a problem', 'problems')} in this test` : `The reviewers found ${plural(hit.n, 'a problem', 'problems')} here`);
    const wire = tripped.get(f.path) ?? (f.previousPath ? tripped.get(f.previousPath) : undefined);
    if (wire) return out('read', `Set off your rule ${wire}`);
    if (isInstructions(f.path, input.instructions ?? [])) return out('read', 'Changes what agents or the checks are told to do');
    if (f.status === 'removed' && rule?.kind === 'test') return out('read', 'A test was removed');
    if (f.status === 'renamed' && lines === 0) return out('mechanical', 'Renamed, nothing else changed');
    if (rule) return out('mechanical', rule.reason);
    if (f.status === 'removed') return out('read', 'Removed');
    const test = proven.get(sourceStem(f.path));
    if (test) return out('covered', `${test} was written first: it failed before this change and passes now`);
    if (t && t.locked.length > 0) return out('read', f.status === 'added' ? 'New code that no test written first is named after' : 'Changed code that no test written first is named after');
    return out('read', f.status === 'added' ? 'New code' : f.status === 'renamed' ? 'Renamed and changed' : 'Changed code');
  });

  const count = (g: ReadGroup) => {
    const of = files.filter((f) => f.group === g);
    return { files: of.length, lines: of.reduce((n, f) => n + f.lines, 0) };
  };
  // To read: blocking findings first, then other findings (most first), then the rest as the pull request lists them.
  const blocking = (f: ReadingFileResult) => Boolean(found.get(f.path)?.blocking);
  const rank = (f: ReadingFileResult) => (blocking(f) ? 0 : f.findings > 0 ? 1 : 2);
  const toRead = files
    .filter((f) => f.group === 'read')
    .map((f, i) => ({ f, i }))
    .sort((a, b) => rank(a.f) - rank(b.f) || b.f.findings - a.f.findings || a.i - b.i)
    .map((x) => x.f.path);
  const split: ReadSplit = { read: count('read'), covered: count('covered'), mechanical: count('mechanical'), total: { files: files.length, lines: files.reduce((n, f) => n + f.lines, 0) } };
  return { files, split, toRead };
}

