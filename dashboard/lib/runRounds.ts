// A task's run as the task page draws it (the pipeline's steps, the timeline's rounds): the timeline's steps cut into rounds (the first
// build, then a new one each time the work goes back), each step with its latest result. Pure, so
// every rule is unit-tested.

import type { HistoryStep, RunPart, TaskDetail } from '@api/types.ts';
import { waitText } from './timeline.ts';

export type StepState = 'done' | 'now' | 'needs' | 'stuck' | 'todo' | 'warn' | 'bad' | 'skipped';

export interface RunStep {
  part: RunPart;
  state: StepState;
  fact: string;
  /** How long the agent or check ran; for Approve, how long it waited. */
  durationMs?: number;
  /** When, to open it in the timeline. Absent for a step still ahead. */
  at?: string;
}

export type RoundKind = 'first' | 'fix' | 'conflict' | 'ci' | 'comments';

export interface Round {
  kind: RoundKind;
  title: string;
  startAt: string;
  steps: RunStep[];
  /** Why the work went back before this round, and how long it waited first. */
  back?: string;
  wait?: string;
  /** The task is working, waiting or stuck in this round. */
  live: boolean;
}

export const PART_TITLES: Record<RunPart, string> = {
  request: 'Request', plan: 'Plan', approve: 'Approve', build: 'Build', conflicts: 'Resolve conflicts', fix: 'Fix', tests: 'Tests', 'local-ci': 'Local CI',
  visual: 'Visual check', review: 'Review', challenge: 'Challenge', pr: 'Pull request', merge: 'Merge',
};
export const CHECK_PARTS: RunPart[] = ['tests', 'local-ci', 'visual', 'review', 'challenge'];
const ORDER: RunPart[] = ['request', 'plan', 'approve', 'build', 'conflicts', 'fix', ...CHECK_PARTS, 'pr', 'merge'];
const isCheck = (p: RunPart | undefined) => Boolean(p && CHECK_PARTS.includes(p));
const FINISHED = new Set(['done', 'cancelled']);

export type RunInput = Pick<TaskDetail, 'history'> & {
  task: Pick<TaskDetail['task'], 'state' | 'resumeState' | 'fixGrant' | 'prNumber' | 'held'>;
  settings?: TaskDetail['workflow']['settings'];
};

interface Cut {
  kind: RoundKind;
  startAt: string;
  steps: HistoryStep[];
  comments?: string;
}

/** Cuts the steps (oldest first) where the work went back. */
function cut(steps: HistoryStep[]): Cut[] {
  const rounds: Cut[] = [];
  for (const s of steps) {
    const at = rounds[rounds.length - 1];
    const worked = at?.steps.some((x) => isCheck(x.part) || x.part === 'pr');
    let kind: RoundKind | null = null;
    if (s.starts === 'conflict' || s.starts === 'ci' || s.starts === 'comments') kind = s.starts;
    else if (s.starts === 'build' && worked) kind = 'first';
    else if (s.part === 'fix' && worked) kind = 'fix';
    if (!at || kind) rounds.push({ kind: kind ?? 'first', startAt: s.at, steps: [s], ...(s.starts === 'comments' ? { comments: s.text } : {}) });
    else at.steps.push(s);
  }
  return rounds;
}

const stateOf = (s: HistoryStep): StepState => (s.kind === 'now' ? 'now' : s.kind === 'needs' ? 'needs' : s.kind === 'stuck' ? 'stuck' : (s.result ?? 'done'));

/** Each step of a round once, with its latest result. An agent's run and its ledger event may both be there. */
function stepsOf(c: Cut): RunStep[] {
  const found = new Map<RunPart, { step: RunStep; runs: HistoryStep[] }>();
  for (const s of c.steps) {
    // The merge ends the whole run, not a round of it: it is drawn once, after them.
    if (!s.part || s.part === 'merge') continue;
    // Resolving a conflict runs the fix agent: until it finishes, only the round says which it is.
    const part = s.part === 'fix' && c.kind === 'conflict' ? 'conflicts' : s.part;
    const before = found.get(part);
    // A run that was cut off has no length, and was still a try.
    const runs = [...(before?.runs ?? []), ...((s.durationMs !== undefined || s.fact === 'stopped') && s.kind !== 'now' ? [s] : [])];
    // A check that never ran has no time to speak of.
    // A review is several reviewers' runs (specialists, the final call): its time is all of them.
    const sum = part === 'review' && runs.length ? runs.reduce((a, r) => a + (r.durationMs ?? 0), 0) : undefined;
    const durationMs = s.kind === 'now' || s.fact === 'did not run' ? undefined : (sum || (s.durationMs ?? before?.step.durationMs));
    found.set(part, { runs, step: { part, state: stateOf(s), fact: s.fact ?? (s.kind === 'now' ? 'running' : ''), at: s.at, ...(durationMs !== undefined ? { durationMs } : {}) } });
  }
  return [...found.values()]
    .map(({ step, runs }) => (step.state === 'done' && runs.length > 1 && runs.some((r) => r.result) ? { ...step, fact: `${step.fact || 'passed'} on try ${runs.length}` } : step))
    .sort((a, b) => ORDER.indexOf(a.part) - ORDER.indexOf(b.part));
}

function titleOf(c: Cut, n: number, fixes: number, conflicts: number, grant: number): string {
  if (c.kind === 'fix') return `Fix, round ${fixes} of ${grant}`;
  if (c.kind === 'conflict') return `Conflict, try ${conflicts}`;
  if (c.kind === 'ci') return 'CI failed on GitHub';
  if (c.kind === 'comments') return 'Comments on the PR';
  return n === 0 ? 'First build' : 'Built again';
}

function backOf(c: Cut, prev: Round, again: boolean): string {
  if (c.kind === 'conflict') return again ? 'Conflicted again' : 'The PR conflicted with the default branch';
  if (c.kind === 'ci') return 'CI failed on GitHub';
  if (c.kind === 'comments') return c.comments?.replace(/^Working on /, '') ?? 'Comments came in';
  if (c.kind === 'first') return 'Built again';
  const bad = prev.steps.find((s) => s.state === 'bad');
  if (!bad) return 'Sent back to fix';
  return bad.part === 'review' && /blocking/.test(bad.fact) ? `Sent back: review found ${bad.fact}` : `Sent back: ${PART_TITLES[bad.part].toLowerCase()} failed`;
}

/** The checks a round is expected to run, from the workflow and what has run so far. */
function expected(rounds: Cut[], settings: RunInput['settings']): RunPart[] {
  const seen = new Set(rounds.flatMap((r) => r.steps.map((s) => s.part)).filter(isCheck));
  const finishedOne = rounds.some((r) => r.steps.some((s) => s.part === 'pr' || s.part === 'review'));
  return CHECK_PARTS.filter(
    (p) =>
      seen.has(p) ||
      (p === 'tests' && !finishedOne) ||
      (p === 'local-ci' && Boolean(settings?.localCi)) ||
      (p === 'review' && (settings?.review ?? 'single') !== 'off') ||
      (p === 'challenge' && settings?.review === 'debate'),
  );
}

export function runRounds(d: RunInput): Round[] {
  const { task } = d;
  const recorded = d.history.filter((s) => !s.current).reverse();
  const current = d.history.find((s) => s.current);
  const cuts = cut(recorded);
  if (!cuts.length) return [];
  const finished = FINISHED.has(task.state);
  let fixes = 0;
  let conflicts = 0;
  const rounds: Round[] = [];
  cuts.forEach((c, i) => {
    if (c.kind === 'fix') fixes++;
    if (c.kind === 'conflict') conflicts++;
    const prev = rounds[i - 1];
    const last = i === cuts.length - 1;
    const before = cuts[i - 1]?.steps[cuts[i - 1].steps.length - 1];
    const wait = before ? waitText(before.at, c.startAt, c.steps[0], before, recorded) : null;
    rounds.push({
      kind: c.kind,
      title: titleOf(c, i, fixes, conflicts, task.fixGrant),
      startAt: c.startAt,
      steps: stepsOf(c),
      ...(prev ? { back: backOf(c, prev, c.kind === 'conflict' && cuts[i - 1].kind === 'conflict') } : {}),
      ...(wait ? { wait: `${wait.span} ${wait.on === 'idle' ? 'with nothing running' : wait.label[0].toLowerCase() + wait.label.slice(1)}` } : {}),
      live: last && !finished && task.state !== 'pr_open',
    });
  });

  // How long the plan waited to be approved.
  const first = rounds[0];
  const plan = recorded.find((s) => s.part === 'plan' && s.fact);
  const approve = first.steps.find((s) => s.part === 'approve');
  if (plan && approve?.at) approve.durationMs = Math.max(0, Date.parse(approve.at) - Date.parse(plan.at));

  const at = rounds[rounds.length - 1];
  if (!at.live) return rounds;
  const put = (step: RunStep) => {
    at.steps = [...at.steps.filter((s) => s.part !== step.part), step].sort((a, b) => ORDER.indexOf(a.part) - ORDER.indexOf(b.part));
  };
  const has = (p: RunPart) => at.steps.find((s) => s.part === p);
  if (task.state === 'stuck') {
    // The last thing that did not pass is where it stopped, else the step it will go back to.
    const bad = [...at.steps].reverse().find((s) => s.state === 'bad' || s.state === 'warn');
    const resume: RunPart = task.resumeState === 'planning' ? 'plan' : task.resumeState === 'building' || task.resumeState === 'approved' ? 'build' : task.resumeState === 'fixing' ? 'fix' : 'review';
    put({ ...(bad ?? has(resume) ?? { part: resume, fact: '' }), state: 'stuck', fact: bad?.fact || 'stuck' });
  } else if (current?.part && !at.steps.some((s) => s.state === 'now')) {
    // Between runs, or waiting for you: the task's own state says where it is.
    const there = has(current.part);
    if (current.kind === 'needs') put({ part: current.part, state: 'needs', fact: task.held ? 'paused' : 'waiting for you', at: current.at });
    else if (!there) put({ part: current.part, state: 'now', fact: current.waiting ? 'waiting' : 'starting', at: current.at });
  }
  // What this round still has to run. A round that is only a plan so far shows the build too.
  const planning: RunPart[] = d.settings?.planMode === 'off' ? [] : ['plan', 'approve'];
  const ahead: RunPart[] = [...(at.kind === 'first' ? [...planning, 'build' as const] : []), ...expected(cuts, d.settings)];
  for (const part of ahead) if (!has(part)) put({ part, state: 'todo', fact: '' });
  return rounds;
}

export interface SummaryCheck extends RunStep {
  /** An earlier or the latest round did not get a pass here. */
  note?: string;
}

export interface Summary {
  /** Request, Plan, Approve, Build. */
  main: RunStep[];
  checks: SummaryCheck[];
  /** Rounds that ran any check. */
  checkRounds: number;
  /** The work the checks sent back, and what an open PR needed: how often, and whether it runs now. */
  loops: { kind: 'fix' | 'conflict' | 'ci' | 'comments'; count: number; live: boolean; /** The task is stuck in this loop's latest round. */ stuck: boolean; at: string }[];
  pr: RunStep;
}

/** The whole run as one map: each step's latest result, with the loops counted. */
export function summaryOf(rounds: Round[], task: RunInput['task']): Summary {
  const all = rounds.flatMap((r) => r.steps);
  const latest = (part: RunPart) => [...all].reverse().find((s) => s.part === part);
  const at = rounds[rounds.length - 1];
  const main = (['request', 'plan', 'approve', 'build'] as const).map((p) => latest(p) ?? { part: p, state: FINISHED.has(task.state) ? ('skipped' as const) : ('todo' as const), fact: '' });
  const withChecks = rounds.filter((r) => r.steps.some((s) => isCheck(s.part) && s.state !== 'todo'));
  const checks = CHECK_PARTS.flatMap((part): SummaryCheck[] => {
    const step = at?.live ? at.steps.find((s) => s.part === part) : latest(part);
    if (!step) return [];
    if (at?.live) return [step];
    const ran = rounds.map((r) => r.steps.find((s) => s.part === part)).filter((s): s is RunStep => Boolean(s));
    const missed = ran.filter((s) => s.state === 'warn').length;
    const failed = ran.filter((s) => s.state === 'bad').length;
    const note = step.state !== 'done' ? undefined : missed ? `${missed} of ${ran.length} did not run` : failed ? `failed ${failed === 1 ? 'once' : `${failed} times`}` : undefined;
    return [{ ...step, ...(note ? { note } : {}) }];
  });
  const loops = (['fix', 'conflict', 'ci', 'comments'] as const).flatMap((kind) => {
    const of = rounds.filter((r) => r.kind === kind);
    if (!of.length) return [];
    const here = of[of.length - 1];
    const work = here.steps.find((s) => s.part === 'fix' || s.part === 'conflicts');
    return [{ kind, count: of.length, live: here === at && here.live && work?.state === 'now', stuck: here === at && here.live && task.state === 'stuck', at: work?.at ?? here.startAt }];
  });
  const pr = latest('pr');
  return { main, checks, checkRounds: withChecks.length, loops, pr: pr ? { ...pr, fact: task.prNumber ? `#${task.prNumber}` : pr.fact } : { part: 'pr', state: FINISHED.has(task.state) ? 'skipped' : 'todo', fact: '' } };
}
