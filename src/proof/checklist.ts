// Proof of work, part 2: the plan checklist. The review agent claims; the factory checks every claim
// against the patch and the repository before anything is shown as verified.
import fs from 'node:fs';
import path from 'node:path';
import type { ChecklistClaim, Deviation, Finding } from '../tasks/types.ts';

export type Check = { ok: true } | { ok: false; reason: string };

export interface ChecklistRow {
  step: number;
  text: string;
  status: ChecklistClaim['status'] | 'missing';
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

/** Checks every claim; null when the reviewer gave no usable checklist. */
export function verifyChecklist(
  steps: string[],
  claims: ChecklistClaim[] | null,
  deviations: Deviation[],
  ctx: { patch: string; testNameExists: (name: string) => boolean },
): ChecklistRow[] | null {
  if (!claims) return null;
  const lines = changedLines(ctx.patch);
  return steps.map((text, i) => {
    const step = i + 1;
    const c = claims.find((x) => x.step === step);
    if (!c) return { step, text, status: 'missing', where: [], tests: [] };
    const deviation = deviations.find((d) => d.step === step);
    // "changed" is only believable when the builder said so, with a reason.
    const status = c.status === 'changed' && !deviation ? 'not_done' : c.status;
    const where = c.where.map((w) => {
      const ranges = lines.get(w.file);
      const lo = Math.min(...w.lines);
      const hi = Math.max(...w.lines);
      const check: Check = !ranges
        ? { ok: false, reason: 'file not changed by this PR' }
        : ranges.some(([a, b]) => a <= hi && b >= lo)
          ? OK
          : { ok: false, reason: `lines ${lo}-${hi} are not changed lines` };
      return { file: w.file, lines: [lo, hi] as [number, number], check };
    });
    const tests = c.tests.map((name) => ({ name, check: ctx.testNameExists(name) ? OK : ({ ok: false, reason: `test "${name}" not found` } as Check) }));
    return { step, text, status, ...(status === 'changed' && deviation ? { reason: deviation.reason } : c.note ? { reason: c.note } : {}), where, tests };
  });
}

/** Not done (or not mentioned) blocks; partly done is a minor finding. */
export function checklistFindings(rows: ChecklistRow[]): Finding[] {
  const out: Finding[] = [];
  for (const r of rows) {
    if (r.status === 'not_done' || r.status === 'missing') out.push({ severity: 'blocking', message: `Plan step ${r.step} not done: ${r.text}` });
    else if (r.status === 'partial') out.push({ severity: 'minor', message: `Plan step ${r.step} only partly done: ${r.text}` });
  }
  return out;
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor', 'dist', 'build', '.next']);
const MAX_FILE = 1024 * 1024;

/** A lookup for test names as literal text in the repository's test files. */
export function testNameIndex(repoDir: string, testFiles: (f: string) => boolean): (name: string) => boolean {
  const texts: string[] = [];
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
          if (fs.statSync(full).size <= MAX_FILE) texts.push(fs.readFileSync(full, 'utf8'));
        } catch {
          /* unreadable: skip */
        }
      }
    }
  };
  walk(repoDir);
  return (name) => name.trim().length > 0 && texts.some((t) => t.includes(name));
}
