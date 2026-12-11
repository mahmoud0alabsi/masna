// The "Proof of work" section of a factory PR description.
import type { Check, ChecklistRow } from './checklist.ts';
import type { Proof, Receipt } from './store.ts';

export interface ProofLinks {
  blob: (path: string, lines?: [number, number]) => string;
  image: (path: string) => string;
}

const TAIL_LINES = 40;
const ICON: Record<ChecklistRow['status'], string> = { done: '✅', changed: '⚠️', partial: '🟡', not_done: '❌', missing: '❌' };
const cell = (s: string) => s.replaceAll('|', '\\|').replaceAll('\n', ' ');
const short = (sha: string) => sha.slice(0, 7);
const notVerified = (c: Check) => (c.ok ? '' : ` _(not verified: ${c.reason})_`);

function receiptBlock(r: Receipt | null): string[] {
  if (!r || !r.command) return ['### Tests', '', 'No `test_command` in the policy, so no tests ran.'];
  const counts = r.counts ? `${r.counts.passed} passed, ${r.counts.failed} failed${r.counts.skipped ? `, ${r.counts.skipped} skipped` : ''}` : 'counts not recognised';
  const out = [`### Tests  ${r.ok ? '✅' : '❌'} ${counts}  (${r.command}, ${Math.round(r.seconds)}s, exit ${r.exitCode})`, ''];
  if (r.changedTests.names.length) out.push(`New or changed tests: ${r.changedTests.names.map((n) => `"${n}"`).join(', ')}`, '');
  else if (r.changedTests.files.length) out.push(`Changed test files: ${r.changedTests.files.map((f) => `\`${f}\``).join(', ')}`, '');
  else out.push('This PR adds or changes no tests.', '');
  if (r.changedByTests.length) out.push(`The test run changed these files, which are part of this commit: ${r.changedByTests.map((f) => `\`${f}\``).join(', ')}`, '');
  const tail = r.tail.split('\n').slice(-TAIL_LINES).join('\n').replaceAll('```', "'''");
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
    for (const r of changed) out.push(`- Step ${r.step}: ${r.reason ?? '(no reason given)'}`);
    out.push('');
  }
  out.push('| | Step | Where | Shown by |', '|---|---|---|---|');
  for (const r of p.checklist) {
    const where = r.where.map((w) => `[${w.file}#L${w.lines[0]}-L${w.lines[1]}](${links.blob(w.file, w.lines)})${notVerified(w.check)}`).join('<br>') || '—';
    const tests = r.tests.map((t) => `"${t.name}"${notVerified(t.check)}`).join('<br>') || '—';
    const text = r.status === 'missing' ? `${r.text} _(the reviewer did not mention this step)_` : r.text;
    out.push(`| ${ICON[r.status]} | ${cell(`${r.step}. ${text}`)} | ${cell(where)} | ${cell(tests)} |`);
  }
  return out;
}

function screenshotBlock(p: Proof, links: ProofLinks): string[] {
  const s = p.screenshots;
  if (!s) return [];
  if ('error' in s) return ['### Screenshots', '', `Screenshots could not be taken: ${s.error}`];
  const pages = [...new Set(s.shots.map((x) => x.page))];
  const out = [`### Screenshots  (${pages.join(', ')})`, '', '| | before | after |', '|---|---|---|'];
  for (const page of pages) {
    for (const width of [...new Set(s.shots.filter((x) => x.page === page).map((x) => x.width))].sort((a, b) => a - b)) {
      const img = (side: string) => {
        const shot = s.shots.find((x) => x.page === page && x.width === width && x.side === side);
        return shot ? `<img src="${links.image(shot.path)}" width="${width > 600 ? 400 : 200}" alt="${side} ${page} at ${width}px">` : '—';
      };
      out.push(`| \`${page}\` ${width}px | ${img('before')} | ${img('after')} |`);
    }
  }
  return out;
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
