// What the Proof tab leads with: four answers to "can I merge this?", and the few things worth a
// person's eyes before they do. Pure, so it is tested alone.

import type { TaskDetail } from '@api/types.ts';

type Proof = NonNullable<TaskDetail['proof']>;
type Finding = TaskDetail['task']['findings'][number];

export type ProofTone = 'done' | 'needs' | 'stuck' | 'idle';

export interface ProofTile {
  id: 'tests' | 'plan' | 'screens' | 'review';
  label: string;
  value: string;
  detail: string;
  tone: ProofTone;
}

export interface Attention {
  kind: 'changed' | 'failed' | 'finding' | 'skipped' | 'unverified';
  title: string;
  text: string;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export const firstLine = (s: string) => s.trim().split('\n')[0];

/** The first sentence, and whatever follows it. */
function sentences(s: string): [string, string] {
  const line = firstLine(s);
  const m = /^(.+?[.!?])\s+(\S.*)$/.exec(line);
  return m ? [m[1], m[2]] : [line, ''];
}

/** Findings still standing: the challenger did not talk them down, and the person did not set them aside. */
const standing = (findings: Finding[]) => findings.filter((f) => !f.dismissed && (f.severity === 'blocking' || f.debate !== 'downgraded'));

function testsTile(p: Proof): ProofTile {
  const r = p.receipt;
  const base = { id: 'tests' as const, label: 'Tests' };
  if (!r || !r.command) return { ...base, value: 'Not run', detail: 'no test command in the policy', tone: 'idle' };
  const detail = r.counts ? `${r.counts.failed} failed · ${r.counts.skipped} skipped` : 'counts not recognised';
  if (!r.ok) return { ...base, value: r.counts?.failed ? `${r.counts.failed} failed` : 'Failed', detail, tone: 'stuck' };
  if (!p.commit) return { ...base, value: 'Not on this commit', detail: 'the pushed commit differs', tone: 'needs' };
  return { ...base, value: r.counts ? `${r.counts.passed} passed` : 'Passed', detail, tone: 'done' };
}

function planTile(p: Proof): ProofTile {
  const base = { id: 'plan' as const, label: 'Plan' };
  if (!p.hasSteps) return { ...base, value: 'No steps', detail: 'the plan has no step list', tone: 'idle' };
  if (!p.checklist) return { ...base, value: 'No checklist', detail: 'the reviewer gave none', tone: 'stuck' };
  const of = (...s: string[]) => p.checklist!.filter((c) => s.includes(c.status)).length;
  const open = of('partial', 'not_done', 'missing', 'unverified');
  const changed = of('changed');
  return {
    ...base,
    value: `${of('done', 'changed')} of ${p.checklist.length}`,
    detail: open ? `${open} not shown as done` : changed ? `${changed} changed on purpose` : 'all done',
    tone: open || changed ? 'needs' : 'done',
  };
}

function screensTile(p: Proof): ProofTile {
  const base = { id: 'screens' as const, label: 'Screens' };
  const s = p.screenshots;
  if (!s) return { ...base, value: 'Not checked', detail: 'no screen changes to open', tone: 'idle' };
  if ('error' in s) return { ...base, value: 'Did not run', detail: 'see why below', tone: 'needs' };
  if (!s.problems) return { ...base, value: plural(s.shots.length, 'picture'), detail: 'not measured', tone: 'idle' };
  const screens = plural(s.checked ?? 0, 'screen');
  if (s.problems.length) return { ...base, value: plural(s.problems.length, 'layout issue'), detail: screens, tone: 'stuck' };
  return { ...base, value: 'No layout issues', detail: `${screens} · phone and desktop`, tone: 'done' };
}

function reviewTile(findings: Finding[]): ProofTile {
  const base = { id: 'review' as const, label: 'Review' };
  if (!findings.length) return { ...base, value: 'No findings', detail: 'nothing to fix', tone: 'done' };
  // A finding the person set aside no longer counts as blocking here; the engine's own gate is not changed by it.
  const blocking = findings.filter((f) => f.severity === 'blocking' && !f.dismissed).length;
  const n = (d: string) => findings.filter((f) => f.debate === d).length;
  const debate = (['agreed', 'downgraded', 'contested', 'added'] as const).filter(n).map((d) => `${n(d)} ${d}`);
  return {
    ...base,
    value: blocking ? `${blocking} blocking` : `${findings.length} minor`,
    detail: debate.join(' · ') || 'not challenged',
    tone: blocking ? 'stuck' : standing(findings).length ? 'needs' : 'idle',
  };
}

export const proofTiles = (p: Proof, findings: Finding[]): ProofTile[] => [testsTile(p), planTile(p), screensTile(p), reviewTile(findings)];

/** The things worth reading before merging; empty when there is nothing. */
export function attention(p: Proof, findings: Finding[]): Attention[] {
  const out: Attention[] = [];
  const r = p.receipt;
  if (r?.command && !r.ok) out.push({ kind: 'failed', title: 'The tests failed.', text: `${r.command} ended with exit ${r.exitCode}.` });
  if (r?.command && !p.commit) out.push({ kind: 'failed', title: 'The tests did not run on the pushed commit.', text: 'What passed is not quite what you would merge.' });
  if (r?.changedByTests.length) out.push({ kind: 'failed', title: 'The test run changed files.', text: r.changedByTests.join(', ') });
  for (const c of p.checklist ?? []) {
    if (c.status === 'changed') out.push({ kind: 'changed', title: `Step ${c.step} was built differently from the plan.`, text: c.reason ?? 'No reason given.' });
    else if (c.status !== 'done') out.push({ kind: 'unverified', title: `Step ${c.step} is not shown as done.`, text: c.reason ?? c.text });
    else if ([...c.where, ...c.tests].some((x) => !x.check.ok)) out.push({ kind: 'unverified', title: `Step ${c.step} cites something that could not be verified.`, text: c.text });
  }
  for (const f of standing(findings)) {
    const from = f.debate === 'agreed' ? ' Reviewer and challenger agree.' : f.debate === 'contested' ? ' The challenger disagrees.' : '';
    const [title, rest] = sentences(f.message);
    out.push({ kind: 'finding', title, text: `${rest}${rest ? ' ' : ''}${f.severity === 'blocking' ? 'Blocking' : 'Minor'}${f.file ? ` · ${f.file}${f.lines ? `:${f.lines[0]}-${f.lines[1]}` : ''}` : ''}${f.foundBy ? ` · found by ${f.foundBy}` : ''}.${from}` });
  }
  const skipped = r?.counts?.skipped ?? 0;
  if (skipped) out.push({ kind: 'skipped', title: `${plural(skipped, 'test')} ${skipped === 1 ? 'is' : 'are'} skipped.`, text: 'Skipped tests prove nothing about this change.' });
  return out;
}

export interface TestGroup {
  suite: string | null;
  file: string | null;
  names: string[];
}

/** New or changed tests, by file and describe block when the record kept them. */
export function testGroups(changed: NonNullable<Proof['receipt']>['changedTests']): TestGroup[] {
  if (changed.byFile?.length) return changed.byFile.flatMap((f) => f.groups.map((g) => ({ suite: g.suite, file: f.file, names: g.names })));
  return changed.names.length ? [{ suite: null, file: null, names: changed.names }] : [];
}

export interface ShotView {
  page: string;
  /** The last thing done on the way there: "Delete Groceries". */
  label: string;
  widths: number[];
}

/** The screens that were photographed, in the order taken. */
export function shotViews(shots: { page: string; width: number }[]): ShotView[] {
  const views: ShotView[] = [];
  for (const s of shots) {
    let v = views.find((x) => x.page === s.page);
    if (!v) views.push((v = { page: s.page, label: s.page.split('→').at(-1)!.trim() || s.page, widths: [] }));
    if (!v.widths.includes(s.width)) v.widths.push(s.width);
  }
  for (const v of views) v.widths.sort((a, b) => a - b);
  return views;
}
