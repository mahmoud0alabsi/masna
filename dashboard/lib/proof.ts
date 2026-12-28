// The words of the Proof tab: which groups of evidence a task has and one line for each (the test
// run, the checks on GitHub, the tests written first, the visual check, the plan's steps), the
// gate's verdict for the Review tab, the short mark on the tab itself, and the
// problems a person must know before deciding, which the Review tab repeats in its top box so
// that moving the evidence to its own tab never hides one. Pure, so it is tested alone.

import type { TaskDetail } from '@api/types.ts';
import { VERDICT_LABELS } from './words.ts';

type Proof = NonNullable<TaskDetail['proof']>;
type Detail = Pick<TaskDetail, 'proof' | 'pr' | 'tests'>;

/** Good, bad, worth a look, or nothing to say. */
export type ProofTone = 'ok' | 'bad' | 'you' | 'dim';
export interface ProofLine {
  text: string;
  tone: ProofTone;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function testsLine(p: Proof): ProofLine {
  const r = p.receipt;
  if (!r || !r.command) return { text: 'Skipped: no test command in the policy', tone: 'dim' };
  if (r.skipped) return { text: `Skipped: ${r.skipped}`, tone: 'dim' };
  const c = r.counts;
  const rest = c ? ` · ${c.failed} failed · ${c.skipped} skipped` : '';
  if (!r.ok) return { text: c?.failed ? `${c.failed} failed · ${c.passed} passed · ${c.skipped} skipped` : `Failed with exit ${r.exitCode}`, tone: 'bad' };
  if (!p.commit) return { text: `${c ? `${c.passed} passed` : 'Passed'}, but not on the pushed commit`, tone: 'you' };
  return { text: `${c ? `${c.passed} passed` : 'Passed'}${rest}`, tone: 'ok' };
}

function planLine(p: Proof): ProofLine {
  if (!p.hasSteps) return { text: 'The plan has no step list', tone: 'dim' };
  if (!p.checklist) return { text: 'The reviewer gave no checklist', tone: 'bad' };
  const of = (...s: string[]) => p.checklist!.filter((c) => s.includes(c.status)).length;
  const open = of('partial', 'not_done', 'missing', 'unverified');
  const changed = of('changed');
  const done = `${of('done', 'changed')} of ${plural(p.checklist.length, 'step')} done`;
  return { text: open ? `${done} · ${open} not shown as done` : changed ? `${done} · ${changed} changed on purpose` : done, tone: open || changed ? 'you' : 'ok' };
}

function screensLine(p: Proof): ProofLine | null {
  const s = p.screenshots;
  if (!s) return null;
  if ('error' in s) return { text: 'Did not run', tone: 'you' };
  if (!s.problems) return { text: `${plural(s.shots.length, 'picture')} · not measured`, tone: 'dim' };
  const screens = plural(s.checked ?? 0, 'screen');
  if (s.problems.length) return { text: `${plural(s.problems.length, 'layout issue')} · ${screens} checked`, tone: 'bad' };
  return { text: `No layout issues · ${screens} checked`, tone: 'ok' };
}

function firstLineOf(t: NonNullable<Detail['tests']>): ProofLine {
  if (t.phase === 'skipped') return { text: 'None were written', tone: 'dim' };
  const red = t.red === 'failed' ? ' · failed before the change' : t.red === 'passed' ? ' · already passed before the change' : '';
  const put = t.restored.length ? ` · ${t.restored.length} put back` : '';
  return { text: `${plural(t.cases.length, 'test')} · ${t.phase === 'locked' ? 'locked' : 'not locked yet'}${red}${put}`, tone: t.red === 'passed' || t.restored.length ? 'you' : t.phase === 'locked' ? 'ok' : 'dim' };
}

function checksLine(pr: NonNullable<Detail['pr']>): ProofLine | null {
  if (pr.state !== 'open' || !pr.checksLive || pr.checks.length === 0) return null;
  const n = (s: string) => pr.checks.filter((c) => c.state === s).length;
  const failed = n('failure');
  const running = n('pending');
  if (failed) return { text: `${failed} of ${plural(pr.checks.length, 'check')} failing on GitHub`, tone: 'bad' };
  if (running) return { text: `${running} of ${plural(pr.checks.length, 'check')} still running on GitHub`, tone: 'dim' };
  return { text: `${plural(pr.checks.length, 'check')} passed on GitHub`, tone: 'ok' };
}

export interface ProofSummary {
  /** The test run Masna made itself. */
  tests: ProofLine | null;
  /** The checks GitHub reports on the open pull request. */
  checks: ProofLine | null;
  /** The tests written before the build. */
  first: ProofLine | null;
  /** The visual check. */
  screens: ProofLine | null;
  /** The plan, step by step. */
  plan: ProofLine | null;
  /** The gate's decision. */
  gate: ProofLine | null;
}

/** One line for each group of the Proof tab; null for a group the task does not have. */
export function proofSummary(d: Detail): ProofSummary {
  const p = d.proof;
  const g = d.pr?.gate;
  const verdict = g ? (VERDICT_LABELS[g.verdict as keyof typeof VERDICT_LABELS] ?? g.verdict) : '';
  return {
    tests: p ? testsLine(p) : null,
    checks: d.pr ? checksLine(d.pr) : null,
    first: d.tests ? firstLineOf(d.tests) : null,
    screens: p ? screensLine(p) : null,
    plan: p ? planLine(p) : null,
    gate: g ? { text: `${g.tier} risk · ${verdict.toLowerCase()}`, tone: g.tier === 'high' ? 'bad' : g.tier === 'medium' ? 'you' : 'ok' } : null,
  };
}

/** The gate's verdict in a few words, for the line that opens how it decided. Null before it has judged. */
export function gateVerdict(d: Detail): ProofLine | null {
  const g = proofSummary(d).gate;
  return g ? { ...g, text: g.text.charAt(0).toUpperCase() + g.text.slice(1) } : null;
}

/** Which groups of evidence the Proof tab has for a task. The gate's decision and the pull request's own facts are not evidence: they are on Review and behind the action bar. */
export interface ProofGroups {
  tests: boolean;
  checks: boolean;
  first: boolean;
  screens: boolean;
  plan: boolean;
}

export function proofGroups(d: Detail, state: string): ProofGroups {
  return {
    tests: Boolean(d.proof),
    checks: Boolean(d.pr && d.pr.state === 'open' && (d.pr.checksLive || d.pr.gate)),
    // While the tests written first wait for the person they are on Review, where the decision is.
    first: Boolean(d.tests) && state !== 'test_review',
    screens: Boolean(d.proof?.screenshots),
    plan: Boolean(d.proof),
  };
}

/** Whether there is any evidence to show, which is whether the task has a Proof tab. */
export function hasProof(d: Detail, state: string): boolean {
  return Object.values(proofGroups(d, state)).some(Boolean);
}

/** One thing in the proof worth knowing before deciding. `bad`: something failed; otherwise it is only not shown to be right. */
export interface ProofProblem {
  text: string;
  bad: boolean;
}

/**
 * What in the proof a person must know before deciding, each in one line: failed tests, a run
 * that is not of the pushed commit, a visual check that found something or did not run, plan
 * steps not shown as done, checks failing on GitHub. Empty when the proof holds nothing of the kind.
 */
export function proofProblems(d: Detail): ProofProblem[] {
  const out: ProofProblem[] = [];
  const say = (text: string, bad = true) => out.push({ text, bad });
  const p = d.proof;
  const r = p?.receipt;
  if (r?.command && !r.ok) say(r.counts?.failed ? `${plural(r.counts.failed, 'test')} failed in the last run.` : 'The tests failed in the last run.');
  if (p && r?.command && r.ok && !p.commit) say('The tests did not run on the pushed commit.', false);
  if (r?.changedByTests.length) say('The test run changed files.');
  const s = p?.screenshots;
  if (s && 'error' in s) say('The visual check did not run.', false);
  else if (s?.problems?.length) say(`The visual check found ${plural(s.problems.length, 'layout issue')}.`);
  if (p?.hasSteps && !p.checklist) say('The reviewer gave no plan checklist.', false);
  const open = p?.checklist?.filter((c) => c.status !== 'done' && c.status !== 'changed').length ?? 0;
  if (open) say(`${plural(open, 'plan step')} ${open === 1 ? 'is' : 'are'} not shown as done.`, false);
  const failing = d.pr?.state === 'open' && d.pr.checksLive ? d.pr.checks.filter((c) => c.state === 'failure').length : 0;
  // Failing CI on a pull request that waits for it is already what the box leads with.
  if (failing && d.pr?.waiting !== 'ci_failing') say(`${plural(failing, 'check')} ${failing === 1 ? 'is' : 'are'} failing on GitHub.`);
  return out;
}

/**
 * The small mark beside the tab's name: "179 pass"; in the bad colour what failed; in the "look
 * at this" colour how many things are not shown to be right. Null when there is nothing short to say.
 */
export function proofMark(d: Detail): { text: string; tone: 'bad' | 'you' | 'faint' } | null {
  const problems = proofProblems(d);
  const r = d.proof?.receipt;
  const bad = problems.filter((x) => x.bad).length;
  if (bad) {
    const failed = r?.command && !r.ok ? (r.counts?.failed ? `${r.counts.failed} failed` : 'failed') : null;
    return { text: failed && bad === 1 ? failed : plural(bad, 'problem'), tone: 'bad' };
  }
  if (problems.length) return { text: `${problems.length} to check`, tone: 'you' };
  if (r?.command && r.skipped) return { text: 'skipped', tone: 'faint' };
  if (r?.command && r.ok) return { text: r.counts ? `${r.counts.passed} pass` : 'pass', tone: 'faint' };
  return null;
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
