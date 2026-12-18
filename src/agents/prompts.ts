// Prompts for the four agent roles, and strict parsing of what comes back.
// Output that does not end in the expected JSON is a failed run, never
// "no findings": a reviewer that cannot answer must not wave a change through.

import type { ChecklistClaim, Deviation, Finding, Task } from '../tasks/types.ts';
import { priorityOfOld } from '../workflow/workflow.ts';

const MAX_DIFF = 120_000;

function taskBlock(t: Task): string {
  return `## Task #${t.id}: ${t.title}\n\n${t.body.trim() || '(no description)'}\n`;
}

export function planPrompt(t: Task, notes: string | null): string {
  return `You are planning a change to the repository in the current directory. Do not edit any files: read and search only.

${taskBlock(t)}
${notes ? `## A reviewer asked for these changes to the previous plan\n\n${notes}\n` : ''}
Write a short plan a teammate can approve in two minutes, in Markdown with these sections:
### What will change and why
### Approach
### Files
### Tests
### Risks and open questions
## Steps
A numbered list of 1 to 12 short steps (one line each) that together make the change. The reviewer will check each one.

Keep it concrete: name real files and functions you found in the repository.
End your answer with a fenced JSON block listing every file you expect to create or change, the same steps word for word,
and (only if the change is visible in the app's UI) up to 6 app paths a person would open to see it:

\`\`\`json
{"files": ["src/example.ts", "test/example.test.ts"], "steps": ["Add the export button", "Escape commas in notes"], "pages": ["/history"]}
\`\`\``;
}

const stepList = (steps: string[]) => (steps.length ? `\n## Plan steps\n\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n` : '');

const DEVIATIONS = `End your answer with a fenced JSON block naming every plan step you changed or skipped on purpose, with the reason (an empty list if none):

\`\`\`json
{"deviations": [{"step": 2, "reason": "why it was changed or skipped"}]}
\`\`\``;

export function buildPrompt(t: Task, steps: string[] = []): string {
  return `You are implementing an approved plan in the repository in the current directory.

${taskBlock(t)}
## Approved plan

${t.plan ?? ''}
${stepList(steps)}
Rules:
- Follow the plan. If something in it turns out to be wrong, make the smallest sensible change and say so in your final message.
- Add or update tests for what you change.
- Do not commit, push, or change git configuration; the factory handles git.
- Do not touch CI configuration, the factory policy file, or secrets.
- Finish with a short summary of what you changed.

${DEVIATIONS}`;
}

export function reviewPrompt(t: Task, diff: string, tests: { ok: boolean; output: string }, steps: string[] = [], deviations: Deviation[] = []): string {
  const d = diff.length > MAX_DIFF ? `${diff.slice(0, MAX_DIFF)}\n[diff truncated]` : diff;
  return `You are reviewing a change before it becomes a pull request. Do not edit any files.

${taskBlock(t)}
## Approved plan

${t.plan ?? ''}
${stepList(steps)}${deviations.length ? `\n## Steps the builder changed or skipped on purpose\n\n${deviations.map((d) => `- Step ${d.step}: ${d.reason}`).join('\n')}\n` : ''}
## Test run (${tests.ok ? 'passed' : 'FAILED'})

\`\`\`
${tests.output.slice(-6000)}
\`\`\`

## Diff

\`\`\`diff
${d}
\`\`\`

Check that the change does what the task and plan say, is correct, has tests, and does nothing unrelated or unsafe.
Give every finding a severity from P1 to P5:
- P5 critical: data loss, a security hole, a crash on a main path, or the change does the opposite of the task.
- P4 major: a real bug or a missing part of the plan that a user or the next developer would hit.
- P3 normal: a bug in an edge case, or a missing test for something that matters.
- P2 minor: clarity, naming, small duplication.
- P1 nitpick: style and taste.
Point at the code: "file", "lines" ([first, last] in the new file) and "evidence" (the lines or test output that show it). Say how sure you are in "confidence" (high, medium, low). Only report P4 or P5 when you can point at the code that proves it.
${steps.length ? `For every plan step, add a "checklist" entry: status "done", "partial", "not_done", or "changed" (only for steps listed as changed on purpose);
"where" lists the changed lines that do it (file and [first, last] line numbers in the new file); "tests" names the tests that show it, exactly as written in the test files.
` : ''}End your answer with a fenced JSON block exactly like this:

\`\`\`json
{"summary": "one or two sentences", "findings": [{"severity": "P4", "file": "src/a.ts", "lines": [12, 14], "evidence": "the code or output that shows it", "confidence": "high", "message": "what is wrong and how to fix it"}]${steps.length ? ', "checklist": [{"step": 1, "status": "done", "where": [{"file": "src/a.ts", "lines": [10, 24]}], "tests": ["exports history as CSV"]}]' : ''}}
\`\`\``;
}

export function fixPrompt(t: Task, findings: Finding[], steps: string[] = []): string {
  const list = findings
    .map((f, i) => `${i + 1}. [${f.priority ? `P${f.priority} ` : ''}${f.severity}]${f.file ? ` ${f.file}${f.lines ? `:${f.lines[0]}-${f.lines[1]}` : ''}:` : ''} ${f.message}${f.evidence ? `\n   Evidence: ${f.evidence.slice(0, 600)}` : ''}`)
    .join('\n');
  return `You are fixing review findings on a change in the repository in the current directory.

${taskBlock(t)}
## Approved plan

${t.plan ?? ''}
${stepList(steps)}
## Findings to fix (all blocking ones must be fixed)

${list}

Rules: fix the findings and keep tests passing; do not commit, push, or change git configuration; do not touch CI configuration, the factory policy file, or secrets. Finish with a short summary.

${DEVIATIONS}`;
}

function lastJson(output: string): any {
  const blocks = [...output.matchAll(/```json\s*\n([\s\S]*?)```/g)];
  const last = blocks.at(-1);
  if (!last) return undefined;
  try {
    return { value: JSON.parse(last[1]), index: last.index! };
  } catch {
    return undefined;
  }
}

/** The numbered list under a "## Steps" heading, or null when there is none. */
function stepsInMarkdown(md: string): string[] | null {
  const m = /^#{2,3}\s+Steps\s*$/m.exec(md);
  if (!m) return null;
  const out: string[] = [];
  for (const line of md.slice(m.index + m[0].length).split('\n')) {
    const item = /^\s*\d+[.)]\s+(.+?)\s*$/.exec(line);
    if (item) out.push(item[1]);
    else if (out.length && line.trim()) break;
  }
  return out;
}

export function parsePlan(output: string): { markdown: string; files: string[]; steps: string[]; pages: string[] } {
  const j = lastJson(output);
  const files = j?.value?.files;
  if (!Array.isArray(files) || !files.every((f: unknown) => typeof f === 'string')) throw new Error('no plan JSON with a "files" list');
  // The file list decides who must approve, so an empty one is never taken as "touches nothing".
  if (!files.length) throw new Error('no files in the plan JSON');
  if (!output.slice(0, j.index).trim()) throw new Error('no plan text before the JSON');
  const markdown = output.slice(0, j.index).trim();
  const steps = j.value.steps;
  const listed = stepsInMarkdown(markdown);
  const ok = Array.isArray(steps) && steps.length >= 1 && steps.length <= 12 && steps.every((s: unknown) => typeof s === 'string') && listed !== null &&
    listed.length === steps.length && listed.every((s, i) => s === String(steps[i]).trim());
  if (!ok) throw new Error('no "## Steps" list (1 to 12 steps) matching the JSON steps');
  const pages = (Array.isArray(j.value.pages) ? j.value.pages : []).filter((x: unknown) => typeof x === 'string' && x.startsWith('/')).slice(0, 6);
  return { markdown, files: [...new Set(files as string[])].map((f) => f.replace(/^\.\//, '')), steps: steps.map((s: string) => s.trim()), pages };
}

export function parseDeviations(output: string): Deviation[] {
  const v = lastJson(output)?.value;
  if (!v || !Array.isArray(v.deviations)) return [];
  return v.deviations
    .filter((d: any) => Number.isInteger(d?.step) && d.step > 0 && typeof d.reason === 'string' && d.reason.trim())
    .map((d: any) => ({ step: d.step, reason: d.reason.trim() }));
}

const STATUSES = ['done', 'changed', 'partial', 'not_done'];

function checklistOf(v: unknown): ChecklistClaim[] | null {
  if (!Array.isArray(v)) return null;
  const ok = v.every(
    (c: any) =>
      Number.isInteger(c?.step) && STATUSES.includes(c.status) && Array.isArray(c.where) && Array.isArray(c.tests) &&
      c.where.every((w: any) => typeof w?.file === 'string' && Array.isArray(w.lines) && w.lines.length === 2 && w.lines.every(Number.isInteger)) &&
      c.tests.every((x: unknown) => typeof x === 'string'),
  );
  if (!ok) return null;
  return v.map((c: any) => ({
    step: c.step, status: c.status, where: c.where.map((w: any) => ({ file: w.file, lines: [w.lines[0], w.lines[1]] })), tests: c.tests,
    ...(typeof c.note === 'string' ? { note: c.note } : {}),
  }));
}

export function parseReview(output: string): { summary: string; findings: Finding[]; checklist: ChecklistClaim[] | null } {
  const j = lastJson(output);
  const v = j?.value;
  const ok = v && Array.isArray(v.findings) && v.findings.every((f: any) => priorityOf(f?.severity) !== null && typeof f.message === 'string');
  if (!ok) throw new Error('no review JSON with valid findings');
  return {
    summary: String(v.summary ?? ''),
    findings: v.findings.map((f: any): Finding => {
      const priority = priorityOf(f.severity)!;
      const lines = Array.isArray(f.lines) && f.lines.length === 2 && f.lines.every((n: unknown) => Number.isInteger(n) && (n as number) > 0) ? ([f.lines[0], f.lines[1]] as [number, number]) : undefined;
      return {
        severity: priority >= 4 ? 'blocking' : 'minor', // the pipeline applies the workflow's line
        priority,
        ...(f.file ? { file: String(f.file) } : {}),
        ...(lines ? { lines } : {}),
        ...(typeof f.evidence === 'string' && f.evidence.trim() ? { evidence: f.evidence.slice(0, 2000) } : {}),
        ...(['high', 'medium', 'low'].includes(f.confidence) ? { confidence: f.confidence } : {}),
        message: f.message,
      };
    }),
    checklist: checklistOf(v.checklist),
  };
}

/** P1..P5 from "P3", "p3", 3, or the old "blocking" / "minor". Null when it is none of these. */
export function priorityOf(v: unknown): 1 | 2 | 3 | 4 | 5 | null {
  if (v === 'blocking' || v === 'minor') return priorityOfOld(v);
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim().replace(/^p/i, '')) : NaN;
  return n === 1 || n === 2 || n === 3 || n === 4 || n === 5 ? n : null;
}
