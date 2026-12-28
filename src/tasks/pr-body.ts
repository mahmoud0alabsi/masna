// The description of a pull request Masna opens: what a person needs to decide first,
// everything else folded away underneath.
//
//   verdict line                 ready, or a draft and why
//   What this PR is for          the problem or feature, in a few sentences
//   Blocking: fix these first    only on a draft with blocking findings
//   What changed                 a few bullets, when the reviewer gave them
//   Needs your attention         findings worth a look, changes from the plan, proof gaps
//   one proof line               tests, local CI, screens
//   <details> Plan / Full review / Proof of work / Review comments Masna worked on
//   footer                       the task and who approved the plan

import type { LocalCiResult } from '../ci/local.ts';
import type { VisualCheck } from '../proof/screenshots.ts';
import type { Receipt } from '../proof/store.ts';
import type { Deviation, Finding, PrComment, Task } from './types.ts';

/** GitHub refuses PR bodies over 65,536 characters. */
export const BODY_LIMIT = 65_000;
/** Findings below the blocking line that still show at the top, at most. */
const MAX_ATTENTION = 5;

export interface PrBodyInput {
  task: Pick<Task, 'id' | 'num' | 'body' | 'plan' | 'linearKey' | 'linearUrl' | 'approvedVia' | 'fixRounds'>;
  /** Who approved the plan, as a PR may name them. */
  approver: string;
  draft: boolean;
  /** summary: the reviewer's (or Masna's note when nothing reviewed it); purpose and changes: the reviewer's, when it gave them. */
  review: { summary: string; purpose?: string; changes?: string[] };
  findings: Finding[];
  /** People's review comments this round worked on. */
  addressed?: PrComment[];
  deviations?: Deviation[];
  planSteps?: number;
  planFiles?: number;
  receipt?: Receipt | null;
  /** The commit the tests ran on: null when they did not run on the pushed one, undefined when not known. */
  testedCommit?: string | null;
  shots?: VisualCheck | { error: string } | null;
  localCi?: LocalCiResult | null;
  /** Changes the plan leaves to the person, because agents may not make them. */
  manual?: string[];
  /** The rendered Proof of work section, or null when it could not be made. */
  proof?: string | null;
  /** Tests written before the code: how many, whether they failed then and pass now. */
  testFirst?: { tests: number; hidden: number; red: boolean; pass: boolean; concerns?: string[] } | null;
  /** Link to lines of a file at the pushed commit. */
  blob?: (file: string, lines?: [number, number]) => string;
}

/** Agent text on one line: no HTML, no headings or table rows of its own. */
const oneLine = (s: string, max = 400) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return (t.length > max ? `${t.slice(0, max).trimEnd()}…` : t).replaceAll('<', '&lt;').replaceAll('>', '&gt;');
};
const short = (sha: string) => sha.slice(0, 7);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const fold = (summary: string, body: string) => ['<details>', `<summary>${summary}</summary>`, '', body.trim(), '', '</details>'];

export function findingsTable(findings: Finding[]): string[] {
  if (!findings.length) return [];
  // With specialists, each finding says which reviewer it came from.
  const by = findings.some((f) => f.foundBy);
  const lines = [`| Severity | Where | Finding |${by ? ' Found by |' : ''}`, `|---|---|---|${by ? '---|' : ''}`];
  for (const f of [...findings].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))) {
    const sev = [f.priority ? `P${f.priority}${f.severity === 'blocking' ? ' (blocks)' : ''}` : f.severity, f.debate && f.debate !== 'agreed' ? f.debate : ''].filter(Boolean).join(', ');
    const where = f.file ? `${f.file}${f.lines ? `:${f.lines[0]}-${f.lines[1]}` : ''}` : '';
    const found = by ? ` ${(f.foundBy ?? (f.debate === 'added' ? 'Challenger' : '')).replaceAll('|', '\\|')} |` : '';
    lines.push(`| ${sev} | ${where} | ${f.message.split('\n')[0].replaceAll('|', '\\|')} |${found}`);
  }
  return lines;
}

/**
 * What the PR is for: the reviewer's words when it gave them, else the plan's "What will change and why",
 * else the first paragraph of the task. Null when there is nothing to say.
 */
export function purposeOf(task: Pick<Task, 'body' | 'plan'>, given?: string): string | null {
  if (given?.trim()) return oneLine(given, 600);
  const section = task.plan?.match(/^#{2,4}\s*What will change[^\n]*\n([\s\S]*?)(?=^#{1,4}\s|```|$(?![\s\S]))/m)?.[1];
  const para = (s: string | undefined) => s?.split(/\n\s*\n/).map((x) => x.trim()).find(Boolean);
  const text = para(section) ?? para(task.body);
  return text ? oneLine(text, 600) : null;
}

function where(f: Finding, blob?: PrBodyInput['blob']): string {
  if (!f.file) return '';
  const label = `${f.file.split('/').pop()}${f.lines ? `:${f.lines[0]}-${f.lines[1]}` : ''}`;
  return blob ? ` ([${label}](${blob(f.file, f.lines)}))` : ` (\`${label}\`)`;
}

/** A finding as one list item: its first line in bold, the rest folded. */
function findingItem(f: Finding, mark: string, blob?: PrBodyInput['blob']): string[] {
  const [head, ...rest] = f.message.trim().split('\n');
  const tag = f.priority ? ` P${f.priority}${f.debate && f.debate !== 'agreed' ? `, ${f.debate}` : ''}.` : '';
  const by = f.foundBy && f.foundBy !== 'General' ? ` ${oneLine(f.foundBy, 60)} reviewer.` : '';
  const out = [`- ${mark} **${oneLine(head, 300)}**${tag}${by}${where(f, blob)}`];
  const more = rest.join('\n').trim();
  if (more) out.push(...fold('Details', ['```', more.slice(-1500).replaceAll('```', "'''"), '```'].join('\n')).map((l) => (l ? `  ${l}` : l)));
  return out;
}

function verdict(i: PrBodyInput, blocking: Finding[]): string {
  const r = i.receipt;
  const tests = !r?.command ? 'No tests ran' : r.skipped ? `Tests were skipped: ${r.skipped}` : r.ok ? 'Tests pass' : 'Tests fail';
  const rounds = i.task.fixRounds ? ` after ${plural(i.task.fixRounds, 'fix round')}` : '';
  if (blocking.length) {
    return `> ⛔ **Draft: needs you before it can merge.** ${plural(blocking.length, 'blocking finding')} still open${rounds}. ${tests}.`;
  }
  if (i.draft) return `> ⚠️ **Draft: too big for Masna to review.** A person needs to read it. ${tests}.`;
  const review = i.findings.length ? 'nothing blocking from review' : 'review found nothing';
  return `> ✅ **Ready for you.** ${tests}, ${review}.`;
}

function proofLine(i: PrBodyInput): string | null {
  const parts: string[] = [];
  const r = i.receipt;
  if (r?.command && r.skipped) parts.push(`**Tests** skipped: ${r.skipped}`);
  else if (r?.command) {
    const counts = r.counts ? `${r.counts.passed} passed${r.counts.failed ? `, ${r.counts.failed} failed` : ''}` : r.ok ? 'passed' : 'failed';
    const on = i.testedCommit ? ` on \`${short(i.testedCommit)}\`` : i.testedCommit === null ? ', not on this commit' : '';
    const added = r.changedTests.names.length ? ` (${r.changedTests.names.length} new or changed)` : '';
    parts.push(`**Tests** ${r.ok ? '✅' : '❌'} ${counts}${on}${added}`);
  }
  const first = i.testFirst;
  if (first) {
    const hidden = first.hidden ? `, ${first.hidden} hidden from the builder` : '';
    parts.push(`**Written first** ${first.pass ? '✅' : '❌'} ${plural(first.tests, 'test')}${hidden}: ${first.red ? 'failed before the change, ' : 'not seen failing first, '}${first.pass ? 'pass now' : 'still failing'}, unchanged since`);
    // What the second reviewer still saw after the tests were rewritten: yours to weigh.
    if (first.concerns?.length) parts.push(`**Still open in the tests** ⚠️ ${first.concerns.map((c) => oneLine(c, 200)).join('; ')}`);
  }
  const ci = i.localCi;
  if (ci && !ci.note) {
    const ran = ci.jobs.filter((j) => j.ok !== null);
    if (ran.length) {
      const bad = ran.filter((j) => j.ok === false);
      parts.push(`**Local CI** ${bad.length ? `❌ ${bad.map((j) => j.name).join(', ')} failed` : `✅ ${ran.map((j) => j.name).join(', ')}`}`);
    }
  }
  const s = i.shots;
  if (s && 'error' in s) parts.push('**Screens** ⚠️ not checked');
  else if (s) parts.push(`**Screens** ${s.problems.length ? `❌ ${plural(s.problems.length, 'problem')}` : `✅ ${s.checked} checked`}`);
  return parts.length ? parts.join(' · ') : null;
}

function attention(i: PrBodyInput, blocking: Finding[]): string[] {
  const items: string[] = [];
  const worth = i.findings
    .filter((f) => f.severity !== 'blocking' && ((f.priority ?? 0) >= 3 || f.debate === 'contested'))
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  for (const f of worth.slice(0, MAX_ATTENTION)) items.push(...findingItem(f, '⚠️', i.blob));
  if (worth.length > MAX_ATTENTION) items.push(`- …and ${worth.length - MAX_ATTENTION} more in **Full review** below.`);
  for (const d of i.deviations ?? []) items.push(`- ✏️ **Changed from the plan, step ${d.step}:** ${oneLine(d.reason, 300)}`);
  if (i.receipt?.command && i.testedCommit === null) items.push('- ❔ **The tests did not run on this exact commit.** See Proof of work.');
  if (i.shots && 'error' in i.shots) items.push(`- ❔ **The visual check did not run:** ${oneLine(i.shots.error, 200)}`);
  else for (const n of i.shots?.notes ?? []) items.push(`- ❔ ${oneLine(n, 300)}`);
  if (!items.length) return [];
  return [blocking.length ? '## Also worth a look' : '## Needs your attention', '', ...items];
}

function reviewFold(i: PrBodyInput): string[] {
  const counts = new Map<string, number>();
  for (const f of i.findings) {
    const k = f.severity === 'blocking' ? 'blocking' : f.priority ? `P${f.priority}` : 'minor';
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const order = ['blocking', 'P5', 'P4', 'P3', 'P2', 'P1', 'minor'];
  const tally = [...counts].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([k, n]) => `${n} ${k}`).join(', ');
  const title = `<b>Full review</b> · ${i.findings.length ? `${plural(i.findings.length, 'finding')} (${tally})` : 'no findings'}${i.task.fixRounds ? `, ${plural(i.task.fixRounds, 'fix round')}` : ''}`;
  const body = [i.review.summary.trim() || '(no summary)', ...(i.findings.length ? ['', ...findingsTable(i.findings)] : [])].join('\n');
  return fold(title, body);
}

function proofFold(proof: string): string[] {
  const lines = proof.trim().split('\n');
  const head = lines[0].match(/^## Proof of work(?: — for commit (\w+))?/);
  const body = head ? lines.slice(1).join('\n') : proof;
  return fold(`<b>Proof of work</b>${head?.[1] ? ` · commit ${head[1]}` : ''} · tests, plan checklist${/### (Screenshots|Visual check)/.test(proof) ? ', screenshots' : ''}`, body);
}

export function renderPrBody(i: PrBodyInput): string {
  const blocking = i.findings.filter((f) => f.severity === 'blocking');
  const purpose = purposeOf(i.task, i.review.purpose);
  const changes = (i.review.changes ?? []).map((c) => oneLine(c, 300)).filter(Boolean).slice(0, 6);
  const top: string[] = [verdict(i, blocking), ''];
  if (purpose) top.push('## What this PR is for', '', purpose, '');
  if (blocking.length) top.push('## Blocking: fix these before merging', '', ...blocking.flatMap((f) => findingItem(f, '⛔', i.blob)), '');
  if (changes.length) top.push('## What changed', '', ...changes.map((c) => `- ${c}`), '');
  if (i.manual?.length) top.push('## Your manual steps', '', ...i.manual.map((s) => `- ${s}`), '');
  const att = attention(i, blocking);
  if (att.length) top.push(...att, '');
  const line = proofLine(i);
  if (line) top.push(line, '');

  const planTitle = ['<b>Plan</b>', i.planSteps ? plural(i.planSteps, 'step') : '', i.planFiles ? plural(i.planFiles, 'file') : ''].filter(Boolean).join(' · ');
  const plan = i.task.plan?.trim() ? fold(planTitle, i.task.plan) : [];
  const review = reviewFold(i);
  const addressed = i.addressed ?? [];
  const comments = addressed.length
    ? fold(`<b>${plural(addressed.length, 'review comment')} Masna worked on</b>`, addressed.map((c) => {
        const at = c.file ? ` on \`${c.file}${c.line ? `:${c.line}` : ''}\`` : '';
        return `- @${c.author}${at}: ${c.body.replaceAll('\n', ' ')}${c.url ? ` ([comment](${c.url}))` : ''}`;
      }).join('\n'))
    : [];
  const task = i.task.linearUrl ? `[${i.task.linearKey ?? 'board card'}](${i.task.linearUrl})` : `task #${i.task.num}`;
  const approved = i.task.approvedVia === 'workflow'
    ? 'Plan started without waiting for approval: every file it names is low risk, and the workflow allows that.'
    : `Plan approved by ${i.approver} (${i.task.approvedVia ?? 'unknown'}).`;
  const footer = [`<sub>Opened by Masna for ${task}. ${approved}</sub>`];

  const build = (proof: string[]) => [...top, ...plan, ...review, ...proof, ...comments, '', ...footer].filter((l, n, a) => !(l === '' && a[n - 1] === '')).join('\n').trim();
  const tooLong = '<details>\n<summary><b>Proof of work</b></summary>\n\nProof of work is too long for the PR description; see the task page on the Masna dashboard.\n\n</details>';
  let body = build(i.proof ? proofFold(i.proof) : []);
  if (body.length > BODY_LIMIT && i.proof) body = build([tooLong]);
  if (body.length > BODY_LIMIT) body = `${body.slice(0, BODY_LIMIT - 200)}\n\n…cut here: the description is too long for GitHub. See the task page on the Masna dashboard.`;
  return body;
}
