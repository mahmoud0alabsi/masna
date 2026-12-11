// Prompts for the four agent roles, and strict parsing of what comes back.
// Output that does not end in the expected JSON is a failed run, never
// "no findings": a reviewer that cannot answer must not wave a change through.

import type { Finding, Task } from '../tasks/types.ts';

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

Keep it concrete: name real files and functions you found in the repository.
End your answer with a fenced JSON block listing every file you expect to create or change, like this:

\`\`\`json
{"files": ["src/example.ts", "test/example.test.ts"]}
\`\`\``;
}

export function buildPrompt(t: Task): string {
  return `You are implementing an approved plan in the repository in the current directory.

${taskBlock(t)}
## Approved plan

${t.plan ?? ''}

Rules:
- Follow the plan. If something in it turns out to be wrong, make the smallest sensible change and say so in your final message.
- Add or update tests for what you change.
- Do not commit, push, or change git configuration; the factory handles git.
- Do not touch CI configuration, the factory policy file, or secrets.
- Finish with a short summary of what you changed.`;
}

export function reviewPrompt(t: Task, diff: string, tests: { ok: boolean; output: string }): string {
  const d = diff.length > MAX_DIFF ? `${diff.slice(0, MAX_DIFF)}\n[diff truncated]` : diff;
  return `You are reviewing a change before it becomes a pull request. Do not edit any files.

${taskBlock(t)}
## Approved plan

${t.plan ?? ''}

## Test run (${tests.ok ? 'passed' : 'FAILED'})

\`\`\`
${tests.output.slice(-6000)}
\`\`\`

## Diff

\`\`\`diff
${d}
\`\`\`

Check that the change does what the task and plan say, is correct, has tests, and does nothing unrelated or unsafe.
A finding is "blocking" only if the change should not be merged without fixing it; everything else is "minor".
End your answer with a fenced JSON block exactly like this:

\`\`\`json
{"summary": "one or two sentences", "findings": [{"severity": "blocking", "file": "src/a.ts", "message": "what is wrong and how to fix it"}]}
\`\`\``;
}

export function fixPrompt(t: Task, findings: Finding[]): string {
  const list = findings.map((f, i) => `${i + 1}. [${f.severity}]${f.file ? ` ${f.file}:` : ''} ${f.message}`).join('\n');
  return `You are fixing review findings on a change in the repository in the current directory.

${taskBlock(t)}
## Approved plan

${t.plan ?? ''}

## Findings to fix (all blocking ones must be fixed)

${list}

Rules: fix the findings and keep tests passing; do not commit, push, or change git configuration; do not touch CI configuration, the factory policy file, or secrets. Finish with a short summary.`;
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

export function parsePlan(output: string): { markdown: string; files: string[] } {
  const j = lastJson(output);
  const files = j?.value?.files;
  if (!Array.isArray(files) || !files.every((f: unknown) => typeof f === 'string')) throw new Error('no plan JSON with a "files" list');
  // The file list decides who must approve, so an empty one is never taken as "touches nothing".
  if (!files.length) throw new Error('no files in the plan JSON');
  if (!output.slice(0, j.index).trim()) throw new Error('no plan text before the JSON');
  return { markdown: output.slice(0, j.index).trim(), files: [...new Set(files as string[])].map((f) => f.replace(/^\.\//, '')) };
}

export function parseReview(output: string): { summary: string; findings: Finding[] } {
  const j = lastJson(output);
  const v = j?.value;
  const ok =
    v && Array.isArray(v.findings) &&
    v.findings.every((f: any) => (f?.severity === 'blocking' || f?.severity === 'minor') && typeof f.message === 'string');
  if (!ok) throw new Error('no review JSON with valid findings');
  return {
    summary: String(v.summary ?? ''),
    findings: v.findings.map((f: any) => ({ severity: f.severity, ...(f.file ? { file: String(f.file) } : {}), message: f.message })),
  };
}
