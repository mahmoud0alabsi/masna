// Test-first: the tests written before the code, and the lock that keeps them as written.
// Agents get the locked files mounted read-only, and Masna compares them on the host after every
// agent run and before every test run. The host check is the guarantee: a container can still move
// a parent folder aside, so nothing here trusts a path the agent could have swapped for a link.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isTestFile, testNames, type TestCounts } from '../proof/receipt.ts';
import type { Finding } from './types.ts';

/** One behaviour a test checks, as the plan or the test writer put it. */
export interface TestCase {
  name: string;
  file?: string;
  hidden?: boolean;
}

export interface TestState {
  /** none: nothing written yet. written: waiting for a person. locked: agents can no longer change them. */
  phase: 'none' | 'written' | 'locked' | 'skipped';
  /** Locked files the agents can see, path to content hash. */
  files: Record<string, string>;
  /** Locked files kept out of the working copy until the pull request opens. */
  hidden: Record<string, string>;
  cases: TestCase[];
  /** The test run before any new test existed. */
  baseline?: { ok: boolean; counts: TestCounts | null };
  /** failed: the new tests failed on the old code, as they should. unverified: the old code already failed. */
  red?: 'failed' | 'unverified' | 'passed';
  /** Why the step was skipped. */
  note?: string;
  /** Locked files an agent changed, which Masna put back. */
  restored: string[];
  /** What the second reviewer still saw after the one rewrite. */
  concerns?: string[];
  /** Test files you changed yourself; the guard on existing tests leaves them alone. */
  yours: string[];
  /** What the task waits on in test_review. */
  waiting?: { why: 'approval' | 'not_red' | 'dispute'; resume: 'building' | 'fixing'; disputes?: Dispute[] };
  /** Your notes for the test writer's next go. */
  rewrite?: string;
  /** Your answer to a dispute you turned down, for the builder. */
  kept?: string;
}

export interface Dispute {
  test: string;
  reason: string;
}

export const emptyTestState = (): TestState => ({ phase: 'none', files: {}, hidden: {}, cases: [], restored: [], yours: [] });

const SUPPORT = /(^|\/)(e2e|fixtures?|__fixtures__|testdata|__mocks__|__snapshots__)\/|(^|\/)conftest\.py$|\.snap$/;
/** A file the test writer may add or change: a test, or what only tests use. */
export const isTestSupportPath = (p: string): boolean => isTestFile(p) || SUPPORT.test(p);

const TEST_CONFIG = /(^|\/)((jest|vitest|playwright|karma|cypress)(\.[a-z]+)?\.(config|setup)\.([cm]?[jt]sx?|json)|\.mocharc(\.[a-z]+)?|pytest\.ini|conftest\.py|tox\.ini|phpunit\.xml(\.dist)?|\.rspec)$/;
const SKIP_MARKER = /\b(it|test|describe|context|suite)\.(skip|only|todo)\b|\b(xit|xdescribe|xtest|fit|fdescribe)\(|@pytest\.mark\.(skip|skipif|xfail)\b|\bpytest\.skip\(|@unittest\.skip|\bt\.Skip(f|Now)?\(|@(Ignore|Disabled)\b|#\[ignore\]/;
const PACKAGE_TEST_SCRIPT = /^[+-]\s*"(test[\w:.-]*|jest|vitest|mocha)"\s*:/;

interface FileChange {
  path: string;
  from: string;
  created: boolean;
  deleted: boolean;
  removed: string[];
  added: string[];
}

/** The files of a unified git diff with the lines each one gained and lost. */
export function patchFiles(patch: string): FileChange[] {
  const out: FileChange[] = [];
  let cur: FileChange | null = null;
  let inHunk = false;
  for (const line of patch.split('\n')) {
    const head = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (head) {
      out.push((cur = { path: head[2], from: head[1], created: false, deleted: false, removed: [], added: [] }));
      inHunk = false;
      continue;
    }
    if (!cur) continue;
    if (line.startsWith('@@')) inHunk = true;
    else if (!inHunk && line.startsWith('new file mode')) cur.created = true;
    else if (!inHunk && line.startsWith('deleted file mode')) cur.deleted = true;
    else if (inHunk && line.startsWith('-')) cur.removed.push(line);
    else if (inHunk && line.startsWith('+')) cur.added.push(line);
  }
  return out;
}

/**
 * Ways a change can weaken the tests that were already there: deleting, editing or skipping one, or
 * changing how tests are run. `allowed` are files the approved plan says must change, locked files
 * (held by their hash) and files you changed yourself. `deletable` are files the plan says to delete:
 * deleting one is allowed, editing it is not.
 */
export function weakenedTests(patch: string, allowed: Iterable<string> = [], deletable: Iterable<string> = []): { file: string; what: string }[] {
  const ok = new Set(allowed);
  const gone = new Set(deletable);
  const out: { file: string; what: string }[] = [];
  for (const f of patchFiles(patch)) {
    if (ok.has(f.path) || ok.has(f.from) || (f.deleted && gone.has(f.from))) continue;
    const add = (what: string) => out.push({ file: f.from, what });
    if (isTestFile(f.from) && !f.created) {
      if (f.deleted) add('was deleted');
      else if (f.from !== f.path && !isTestFile(f.path)) add(`was renamed to ${f.path}, where it no longer runs as a test`);
      else if (f.removed.length) add('has lines of an existing test changed or removed');
    }
    if (isTestFile(f.path) && f.added.some((l) => SKIP_MARKER.test(l))) add('has a test skipped, or narrowed to run only some');
    if (TEST_CONFIG.test(f.from) && !f.created) add('changes how the tests run');
    if (path.basename(f.path) === 'package.json' && !f.created && f.removed.some((l) => PACKAGE_TEST_SCRIPT.test(l))) add('changes the test script');
  }
  return out;
}

export function guardFindings(patch: string, allowed: Iterable<string> = [], deletable: Iterable<string> = []): Finding[] {
  return weakenedTests(patch, allowed, deletable).map(({ file, what }) => ({
    severity: 'blocking' as const, priority: 5 as const, file,
    message: `Guarded test: \`${file}\` ${what}, and the approved plan did not ask for it. Put it back as it was and make the code pass it.`,
  }));
}

/** Test names on the added lines of these files. */
export function addedTestCount(patch: string, files: string[]): number {
  return patchFiles(patch).filter((f) => files.includes(f.path)).reduce((n, f) => n + f.added.reduce((m, l) => m + testNames(l).length, 0), 0);
}

/**
 * Whether the run after the change really ran the new tests: nothing newly skipped, and at least the
 * old tests plus the new ones. Null when it did (or the counts cannot tell).
 */
export function missingTests(baseline: TestCounts | null, now: TestCounts | null, added: number): string | null {
  if (!baseline || !now) return null;
  if (now.skipped > baseline.skipped) return `${now.skipped - baseline.skipped} more tests are skipped than before`;
  const want = baseline.passed + baseline.failed + added;
  const ran = now.passed + now.failed;
  return ran < want ? `${ran} tests ran, but at least ${want} should have (${baseline.passed + baseline.failed} from before and ${added} new)` : null;
}

// ---- the files ----

const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

/** A path that stays inside its folder; anything else is refused. */
function inside(root: string, rel: string): string {
  const n = path.posix.normalize(rel);
  if (!n || n === '.' || n === '..' || n.startsWith('../') || path.posix.isAbsolute(n)) throw new Error(`refusing to touch "${rel}"`);
  return path.join(root, n);
}

/** Whether the file is a plain file reached through plain folders only (no links). */
export function isPlainFile(root: string, rel: string): boolean {
  const parts = path.relative(root, inside(root, rel)).split(path.sep);
  let at = root;
  for (const [i, part] of parts.entries()) {
    at = path.join(at, part);
    const st = fs.lstatSync(at, { throwIfNoEntry: false });
    if (!st || st.isSymbolicLink() || (i === parts.length - 1 ? !st.isFile() : !st.isDirectory())) return false;
  }
  return true;
}

/** Writes a file without ever writing through a link: whatever stands in the way is removed first. */
export function place(root: string, rel: string, data: Buffer): void {
  const parts = path.relative(root, inside(root, rel)).split(path.sep);
  let at = root;
  fs.mkdirSync(root, { recursive: true });
  for (const part of parts.slice(0, -1)) {
    at = path.join(at, part);
    const st = fs.lstatSync(at, { throwIfNoEntry: false });
    if (st && !st.isDirectory()) fs.rmSync(at, { recursive: true, force: true });
    if (!st || !st.isDirectory()) fs.mkdirSync(at);
  }
  const file = path.join(at, parts.at(-1)!);
  fs.rmSync(file, { recursive: true, force: true });
  fs.writeFileSync(file, data);
}

/** Keeps a copy of each file in `vault` and returns the hashes that lock them. */
export function keep(repo: string, vault: string, files: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of files) {
    if (!isPlainFile(repo, f)) continue;
    const data = fs.readFileSync(path.join(repo, f));
    place(vault, f, data);
    out[f] = sha(data);
  }
  return out;
}

/** Puts back every locked file that differs from its copy; returns their paths. */
export function restore(repo: string, vault: string, locked: Record<string, string>): string[] {
  fs.mkdirSync(vault, { recursive: true });
  const out: string[] = [];
  for (const [f, hash] of Object.entries(locked)) {
    if (isPlainFile(repo, f) && sha(fs.readFileSync(path.join(repo, f))) === hash) continue;
    place(repo, f, fs.readFileSync(inside(vault, f)));
    out.push(f);
  }
  return out;
}

/** Takes files out of the working copy (hidden tests, after a test run). */
export function remove(repo: string, files: string[]): void {
  for (const f of files) if (isPlainFile(repo, f)) fs.rmSync(path.join(repo, f));
}

/** Mounts that make the locked files read-only in a container whose working copy is at /work. */
export function lockMounts(repo: string, files: string[]): { host: string; container: string; readOnly: true }[] {
  return files
    .filter((f) => !f.includes(':') && isPlainFile(repo, f))
    .map((f) => ({ host: path.join(repo, f), container: `/work/${f}`, readOnly: true as const }));
}
