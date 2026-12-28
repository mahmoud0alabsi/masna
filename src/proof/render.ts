// The "Proof of work" section of a factory PR description.
import type { Check, ChecklistRow } from './checklist.ts';
import type { Proof, Receipt } from './store.ts';

export interface ProofLinks {
  blob: (path: string, lines?: [number, number]) => string;
  image: (path: string) => string;
}

const TAIL_LINES = 40;
const TAIL_CHARS = 4000;
const LINE_CHARS = 300;
/** GitHub refuses PR bodies over 65,536 characters. */
const BODY_LIMIT = 65_000;
const ICON: Record<ChecklistRow['status'], string> = { done: '✅', changed: '⚠️', partial: '🟡', not_done: '❌', missing: '❌', unverified: '❔' };
/**
 * Agent-sourced text (step text, reasons, test names, paths, error tails): one line, no HTML, no table breaks.
 * It can never start a heading or a table row of its own.
 */
const inline = (s: string, max = 500) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return (one.length > max ? `${one.slice(0, max)}…` : one).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '\\|').replaceAll('`', "'");
};
const cell = (s: string) => s.replaceAll('\n', ' ');
const attr = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;');
const short = (sha: string) => sha.slice(0, 7);
const notVerified = (c: Check) => (c.ok ? '' : ` _(not verified: ${inline(c.reason, 300)})_`);

function receiptBlock(r: Receipt | null): string[] {
  if (!r || !r.command) return ['### Tests', '', 'No `test_command` in the policy, so no tests ran.'];
  const counts = r.counts ? `${r.counts.passed} passed, ${r.counts.failed} failed${r.counts.skipped ? `, ${r.counts.skipped} skipped` : ''}` : 'counts not recognised';
  const out = [`### Tests  ${r.skipped ? `skipped: ${r.skipped}` : `${r.ok ? '✅' : '❌'} ${counts}`}  (${r.command}, ${Math.round(r.seconds)}s, exit ${r.exitCode})`, ''];
  if (r.changedTests.names.length) out.push(`New or changed tests: ${r.changedTests.names.map((n) => `"${inline(n, 200)}"`).join(', ')}`, '');
  else if (r.changedTests.files.length) out.push(`Changed test files: ${r.changedTests.files.map((f) => `\`${inline(f, 200)}\``).join(', ')}`, '');
  else out.push('This PR adds or changes no tests.', '');
  if (r.changedByTests.length) out.push(`The test run changed these files, which are part of this commit: ${r.changedByTests.map((f) => `\`${inline(f, 200)}\``).join(', ')}`, '');
  const lines = r.tail.split('\n').slice(-TAIL_LINES).map((l) => (l.length > LINE_CHARS ? `${l.slice(0, LINE_CHARS)}…` : l));
  const tail = lines.join('\n').slice(-TAIL_CHARS).replaceAll('```', "'''");
  out.push(`<details><summary>Last ${TAIL_LINES} lines of output</summary>`, '', '```', tail, '```', '', '</details>');
  return out;
}

function checklistBlock(p: Proof, links: ProofLinks): string[] {
  if (!p.hasSteps) return ['### Plan checklist', '', "This task's plan has no step list."];
  if (!p.checklist) return ['### Plan checklist', '', 'Checklist missing: the reviewer did not give a usable checklist.'];
  const out = ['### Plan checklist', ''];
  const changed = p.checklist.filter((r) => r.status === 'changed');
  if (changed.length) {
    out.push('**Changed from the approved plan**', '');
    for (const r of changed) out.push(`- Step ${r.step}: ${r.reason ? inline(r.reason) : '(no reason given)'}`);
    out.push('');
  }
  out.push('| | Step | Where | Shown by |', '|---|---|---|---|');
  for (const r of p.checklist) {
    const where = r.where.map((w) => `[${inline(w.file, 200)}#L${w.lines[0]}-L${w.lines[1]}](${links.blob(w.file, w.lines)})${notVerified(w.check)}`).join('<br>') || '—';
    const ranByFactory = r.status === 'done' && !r.where.length && !r.tests.length && r.reason;
    const tests = r.tests.map((t) => `"${inline(t.name, 200)}"${notVerified(t.check)}`).join('<br>') || (ranByFactory ? inline(r.reason!) : '—');
    const note = r.status === 'missing' ? ' _(the reviewer did not mention this step)_' : r.status === 'unverified' ? ' _(claimed done, not verified)_' : '';
    out.push(`| ${ICON[r.status]} | ${cell(`${r.step}. ${inline(r.text)}${note}`)} | ${cell(where)} | ${cell(tests)} |`);
  }
  return out;
}

function screenshotBlock(p: Proof, links: ProofLinks): string[] {
  const s = p.screenshots;
  if (!s) return [];
  if ('error' in s) return ['### Visual check', '', `The visual check did not run: ${inline(s.error)}`];
  const pages = [...new Set(s.shots.map((x) => x.page))];
  const names = pages.length ? `  (${pages.map((x) => `\`${inline(x, 100)}\``).join(', ')})` : '';
  const out = s.problems ? [`### Visual check${names}`, ''] : [`### Screenshots${names}`, ''];
  if (s.problems?.length) out.push('Cut off or sticking out, and not so before the change:', '', ...s.problems.map((x) => `- ❌ \`${inline(x.view, 100)}\`: ${inline(x.text, 300)}`), '');
  else if (s.problems) out.push(`✅ Nothing new is cut off or sticks out on ${s.checked ?? pages.length} screen${(s.checked ?? pages.length) === 1 ? '' : 's'}, at phone and desktop width.`, '');
  if (s.notes?.length) out.push(...s.notes.map((n) => `- ⚠️ ${inline(n, 300)}`), '');
  if (!s.shots.length) return out;
  out.push('| | before | after |', '|---|---|---|');
  for (const page of pages) {
    for (const width of [...new Set(s.shots.filter((x) => x.page === page).map((x) => x.width))].sort((a, b) => a - b)) {
      const img = (side: string) => {
        const shot = s.shots.find((x) => x.page === page && x.width === width && x.side === side);
        return shot ? `<img src="${attr(links.image(shot.path))}" width="${width > 600 ? 400 : 200}" alt="${attr(`${side} ${page} at ${width}px`)}">` : '—';
      };
      out.push(`| \`${inline(page, 100)}\` ${width}px | ${img('before')} | ${img('after')} |`);
    }
  }
  return out;
}

/** The PR body with the proof, or with a note instead when together they are too long for GitHub. */
export function withProof(body: string, proof: string): string {
  const full = `${body}\n\n${proof}`;
  if (full.length <= BODY_LIMIT) return full;
  return `${body.slice(0, BODY_LIMIT - 200)}\n\n## Proof of work\n\nProof of work is too long for the PR description; see the task page on the Masna dashboard.`;
}

export function renderProof(p: Proof, links: ProofLinks, prHead?: string): string {
  const out = [p.commit ? `## Proof of work — for commit ${short(p.commit)}` : '## Proof of work', ''];
  if (!p.commit) out.push('> The tests did not run on this commit.', '');
  else if (prHead && prHead !== p.commit) out.push(`> Newer commits than ${short(p.commit)} are not covered.`, '');
  out.push(...receiptBlock(p.receipt), '', ...checklistBlock(p, links));
  const shots = screenshotBlock(p, links);
  if (shots.length) out.push('', ...shots);
  return out.join('\n');
}
