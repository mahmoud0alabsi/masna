// A reviewer cannot run anything. It can write a test for a finding, or a change that breaks the code
// for a "no test covers this" claim; Masna runs it on a copy of the working tree and tells the
// reviewer what happened. The copy is thrown away, so nothing of it reaches the pull request.
import fs from 'node:fs';
import path from 'node:path';
import type { Severity } from '../workflow/workflow.ts';
import type { Finding } from './types.ts';

/** The most one review round runs: each is a whole test run. */
export const PROBES_PER_ROUND = 3;
const MAX_FILE = 100_000;

export interface Probe {
  /** New files, usually one test that fails when the problem is real. */
  files: { path: string; content: string }[];
  /** Replacements in existing files, each of text that occurs exactly once. */
  edits: { path: string; find: string; replace: string }[];
}

/** A probe from a reviewer's answer, or null when there is none it could run. */
export function parseProbe(v: any): Probe | null {
  const str = (x: unknown) => typeof x === 'string' && x.length <= MAX_FILE;
  const list = (x: unknown): any[] => (Array.isArray(x) ? x.slice(0, 5) : []);
  const files = list(v?.files).filter((f) => str(f?.path) && str(f?.content)).map((f) => ({ path: f.path, content: f.content }));
  const edits = list(v?.edits).filter((e) => str(e?.path) && str(e?.find) && e.find && str(e?.replace)).map((e) => ({ path: e.path, find: e.find, replace: e.replace }));
  return files.length || edits.length ? { files, edits } : null;
}

/** The full path of a file of the copy, or null when it could land outside it. */
function inside(root: string, rel: string): string | null {
  const parts = rel.split(/[\\/]/);
  if (path.isAbsolute(rel) || parts.some((x) => !x || x === '..' || x === '.git')) return null;
  // Walk down: a symlink anywhere on the way could point out of the copy.
  let at = root;
  for (const part of parts) {
    at = path.join(at, part);
    if (fs.lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
  }
  return at;
}

/** Writes the probe into the copy, or says why it cannot be. */
export function applyProbe(root: string, probe: Probe): string | null {
  for (const f of probe.files) {
    const to = inside(root, f.path);
    if (!to) return `${f.path} is not a path inside the repository`;
    if (fs.existsSync(to)) return `${f.path} already exists; a probe adds new files and changes others with edits`;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, f.content);
  }
  for (const e of probe.edits) {
    const at = inside(root, e.path);
    if (!at || !fs.existsSync(at)) return `${e.path} is not a file of the repository`;
    const text = fs.readFileSync(at, 'utf8');
    const parts = text.split(e.find);
    if (parts.length !== 2) return `the text to replace occurs ${parts.length - 1} times in ${e.path}, not once`;
    fs.writeFileSync(at, parts.join(e.replace));
  }
  return null;
}

export interface ProbeRun {
  finding: Finding;
  /** Null when the probe could not be applied; `output` says why. */
  passed: boolean | null;
  output: string;
}

export interface ProbeVerdict {
  finding: number;
  verdict: 'confirm' | 'drop';
  severity?: Severity;
}

/** The findings as the reviewer's verdicts leave them. A finding without a verdict stays as it was. */
export function applyVerdicts(findings: Finding[], runs: ProbeRun[], verdicts: ProbeVerdict[]): { findings: Finding[]; confirmed: number; dropped: number } {
  const by = new Map(verdicts.map((v) => [runs[v.finding - 1].finding, v]));
  let confirmed = 0;
  let dropped = 0;
  const out = findings.flatMap((f): Finding[] => {
    const v = by.get(f);
    if (!v) return [f];
    if (v.verdict === 'drop') {
      dropped++;
      return [];
    }
    confirmed++;
    return [v.severity ? { ...f, priority: v.severity, severity: v.severity >= 4 ? 'blocking' : 'minor' } : f];
  });
  return { findings: out, confirmed, dropped };
}
