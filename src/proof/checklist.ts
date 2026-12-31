// Proof of work, part 2: the plan checklist. The review agent claims; the factory checks every claim
// against the patch and the repository before anything is shown as verified.
import fs from 'node:fs';
import path from 'node:path';
import type { ChecklistClaim, Deviation, Finding } from '../tasks/types.ts';
import { testNames } from './receipt.ts';

export type Check = { ok: true } | { ok: false; reason: string };

export interface ChecklistRow {
  step: number;
  text: string;
  /** 'unverified': claimed done, but nothing the reviewer cited checked out. */
  status: ChecklistClaim['status'] | 'missing' | 'unverified';
  reason?: string;
  where: { file: string; lines: [number, number]; check: Check }[];
  tests: { name: string; check: Check }[];
}

/** New-file line ranges of added lines per file, from unified-diff hunks (adjacent lines merged). */
export function changedLines(patch: string): Map<string, [number, number][]> {
  const out = new Map<string, [number, number][]>();
  let file: string | null = null;
  let line = 0;
  for (const raw of patch.split('\n')) {
    if (raw.startsWith('diff --git ')) {
      file = null;
      continue;
    }
    const head = /^\+\+\+ (?:b\/(.+)|\/dev\/null)$/.exec(raw);
    if (head) {
      file = head[1] ?? null;
      if (file && !out.has(file)) out.set(file, []);
      continue;
    }
    if (raw.startsWith('--- ')) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      line = Number(hunk[1]);
      continue;
    }
    if (!file || !line) continue;
    if (raw.startsWith('+')) {
      const ranges = out.get(file)!;
      const last = ranges.at(-1);
      if (last && last[1] === line - 1) last[1] = line;
      else ranges.push([line, line]);
      line++;
    } else if (raw.startsWith(' ')) line++;
  }
  return out;
}

const OK: Check = { ok: true };
/** A claimed range wider than this says nothing about where the step was done, unless the change wrote most of it. */
const MAX_RANGE = 200;

const addedIn = (ranges: [number, number][], lo: number, hi: number) =>
  ranges.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, hi) - Math.max(a, lo) + 1), 0);

const norm = (x: string) => x.replace(/\s+/g, ' ').trim();

export interface Ran {
  command: string | null;
  ok: boolean;
}

/**
 * The commands Masna ran and saw pass that are all a plan step asks for, or null. Such a step has
 * nothing in the patch to point at, so Masna's own run is the evidence. A step with commands in
 * backticks counts only when each of them is part of a command that ran. One in words counts for the
 * tests or a typecheck on the test command, and for a lint, build or typecheck on a check command.
 */
export function commandsFor(text: string, test: Ran | undefined, checks: Ran[] = []): string[] | null {
  const passed = [test, ...checks].filter((r): r is Ran => Boolean(r?.ok && r.command)).map((r) => r.command!);
  const quoted = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  if (quoted.length) {
    const parts = quoted.flatMap((q) => q.split(/&&|\|\||;/)).map(norm).filter(Boolean);
    const found = parts.map((part) => passed.find((c) => norm(c).includes(part)));
    return found.length && found.every(Boolean) ? [...new Set(found as string[])] : null;
  }
  if (!/\b(re-?run|run)\b/i.test(text)) return null;
  const own = test?.ok ? test.command : null;
  if (own && /\b(tests?|test suite|typecheck|type-check|type check)\b/i.test(text)) return [own];
  const word = /\b(lint|build|typecheck)\b/i.exec(text)?.[1].toLowerCase();
  const check = word ? checks.find((r) => r.ok && r.command?.toLowerCase().includes(word)) : undefined;
  return check ? [check.command!] : null;
}

/** Checks every claim; null when the reviewer gave no usable checklist. */
export function verifyChecklist(
  steps: string[],
  claims: ChecklistClaim[] | null,
  deviations: Deviation[],
  ctx: { patch: string; testNameExists: (name: string) => boolean; ran?: Ran; checks?: Ran[] },
): ChecklistRow[] | null {
  if (!claims) return null;
  const lines = changedLines(ctx.patch);
  return steps.map((text, i) => {
    const step = i + 1;
    const c = claims.find((x) => x.step === step);
    if (!c) return { step, text, status: 'missing', where: [], tests: [] };
    const deviation = deviations.find((d) => d.step === step);
    // "changed" is only believable when the builder said so, with a reason; a step the builder dropped on purpose is "changed".
    let status: ChecklistRow['status'] = c.status === 'changed' && !deviation ? 'not_done' : c.status === 'not_done' && deviation ? 'changed' : c.status;
    const where = c.where.map((w) => {
      const ranges = lines.get(w.file);
      const lo = Math.min(...w.lines);
      const hi = Math.max(...w.lines);
      const check: Check = !ranges
        ? { ok: false, reason: 'file not changed by this PR' }
        : hi - lo + 1 > MAX_RANGE && addedIn(ranges, lo, hi) * 2 <= hi - lo + 1
          ? { ok: false, reason: `lines ${lo}-${hi} are too wide a range to check` }
          : ranges.some(([a, b]) => a <= hi && b >= lo)
          ? OK
          : { ok: false, reason: `lines ${lo}-${hi} are not changed lines` };
      return { file: w.file, lines: [lo, hi] as [number, number], check };
    });
    const tests = c.tests.map((name) => ({ name, check: ctx.testNameExists(name) ? OK : ({ ok: false, reason: `test "${name}" not found` } as Check) }));
    // Done is shown as done only on evidence: every place claimed is a changed one, and a step that names
    // tests has a real one. One wrong name beside a real one (a fixture, say) is shown but does not fail it.
    const checks = [...where.map((w) => w.check), ...tests.map((t) => t.check)];
    const proven = checks.some((x) => x.ok) && where.every((w) => w.check.ok) && (!tests.length || tests.some((t) => t.check.ok));
    // A "run the tests" step: the factory's own passing run of that command is the evidence.
    const byRun = status === 'done' && !checks.length ? commandsFor(text, ctx.ran, ctx.checks) : null;
    if (byRun) return { step, text, status, reason: `Masna ran ${byRun.map((c) => `\`${c}\``).join(' and ')} and it passed.`, where, tests };
    if (status === 'done' && !proven) status = 'unverified';
    return { step, text, status, ...(status === 'changed' && deviation ? { reason: deviation.reason } : c.note ? { reason: c.note } : {}), where, tests };
  });
}

/** Not done blocks; partly done and not mentioned are minor findings. One Masna could not check is only a note on the checklist. */
export function checklistFindings(rows: ChecklistRow[]): Finding[] {
  const out: Finding[] = [];
  for (const r of rows) {
    if (r.status === 'not_done') out.push({ severity: 'blocking', priority: 4, message: `Plan step ${r.step} not done: ${r.text}` });
    // The fix agent cannot fix what the reviewer left out or could not show, so these never block.
    else if (r.status === 'missing') out.push({ severity: 'minor', priority: 2, message: `Plan step ${r.step} was not mentioned by the reviewer: ${r.text}` });
    else if (r.status === 'partial') out.push({ severity: 'minor', priority: 2, message: `Plan step ${r.step} only partly done: ${r.text}` });
  }
  return out;
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor', 'dist', 'build', '.next']);
const MAX_FILE = 1024 * 1024;

/** A lookup for whole test names written in the repository's test files. */
export function testNameIndex(repoDir: string, testFiles: (f: string) => boolean): (name: string) => boolean {
  const names = new Set<string>();
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(full);
      } else if (e.isFile() && testFiles(path.relative(repoDir, full).split(path.sep).join('/'))) {
        try {
          if (fs.statSync(full).size <= MAX_FILE) for (const n of testNames(fs.readFileSync(full, 'utf8'))) names.add(n.trim());
        } catch {
          /* unreadable: skip */
        }
      }
    }
  };
  walk(repoDir);
  return (name) => names.has(name.trim());
}
