// The task page's pipeline: one task's run as steps in three lanes, by who does each (you, the
// agents, Masna), left to right. Which steps there are, where each stands and what it says come
// from the run's summary (lib/runRounds.ts) and the task's stages (lib/pipeline.ts); where each box
// and line is drawn is worked out here too. Pure, so every rule is unit-tested.

import type { TaskPr, TaskState, TaskTests } from '@api/types.ts';
import type { Stage } from './pipeline.ts';
import { PART_TITLES, type RunStep, type StepState, type Summary } from './runRounds.ts';

export type Lane = 'you' | 'agent' | 'masna';
export const LANES: Lane[] = ['you', 'agent', 'masna'];
export const LANE_NAMES: Record<Lane, string> = { you: 'You', agent: 'Agents', masna: 'Masna' };

export type LaneStepKey =
  | 'request' | 'plan' | 'approve' | 'tests-first' | 'tests-approve' | 'build' | 'fix' | 'checks' | 'review'
  | 'pr-fix' | 'pr' | 'gate' | 'yours' | 'merge' | 'watch';

export interface LaneStep {
  key: LaneStepKey;
  title: string;
  lane: Lane;
  /** The column, from 0. A step right under the one before it shares its column. */
  col: number;
  state: StepState;
  /** The step's result in a few words: "179 passed", "2 rounds", "high risk". */
  fact: string;
  /** When it happened, to open it in the timeline. Absent for a step with no timeline entry. */
  at?: string;
  /** What the step stands for when it sums several: "Tests: 179 passed · Local CI: passed". */
  detail?: string;
  /** A fix that goes back and forth with the step under it, with its rounds counted in `fact`. */
  loop?: boolean;
}

export interface TaskLanes {
  /** In the order the work flows. A loop's step comes right before the step it loops with. */
  steps: LaneStep[];
  cols: number;
  /** The way forward, step to step. Solid once the work has passed along it. */
  links: { from: LaneStepKey; to: LaneStepKey; done: boolean }[];
}

export interface LanesInput {
  summary: Summary;
  stages: Stage[];
  taskState: TaskState;
  /** The gate's risk for the task's PR, once it has judged it. */
  gateTier?: string | null;
  /** The task's PR as the task knows it. */
  pr?: Pick<TaskPr, 'state' | 'waiting' | 'mergedBy'> | null;
  /** Tests written before the build, when the task has them. */
  tests?: Pick<TaskTests, 'phase' | 'cases' | 'files'> | null;
  /** The workflow asks the person to approve the tests written first. */
  testApproval?: boolean;
  /** An agent or a check is at work on the open PR, so for now it waits on nobody. */
  busy?: boolean;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const FINISHED: TaskState[] = ['done', 'cancelled'];
const MASNA_CHECKS = ['tests', 'local-ci', 'visual'] as const;
/** A summed step takes the state that most needs saying. */
const WORST: StepState[] = ['stuck', 'now', 'needs', 'bad', 'warn', 'done', 'todo', 'skipped'];
const PR_LOOP_TITLE = { conflict: 'Conflicts', ci: 'Fix CI', comments: 'Fix comments' } as const;
/** The stage a stuck task stopped on, as a step of the lanes. */
const STAGE_STEP: Record<string, LaneStepKey> = {
  request: 'plan', plan: 'plan', approve: 'approve', build: 'build', 'local-ci': 'checks', review: 'review', challenge: 'review', pr: 'pr', 'pr-fixes': 'pr', 'ci-fixes': 'pr', merge: 'merge', watch: 'watch',
};

/** The checks Masna runs itself (tests, local CI, the visual check) as one step. */
function checksStep(checks: Summary['checks'], stuck: boolean): Omit<LaneStep, 'lane' | 'col'> | null {
  const mine = checks.filter((c) => (MASNA_CHECKS as readonly string[]).includes(c.part));
  if (!mine.length) return null;
  let state = WORST.find((s) => mine.some((c) => c.state === s)) ?? 'todo';
  // Some ran and some have not: it is in the middle of them.
  if (state === 'done' && mine.some((c) => c.state === 'todo')) state = 'now';
  if (state === 'bad' && stuck) state = 'stuck';
  const said = (c: RunStep) => c.fact || (c.state === 'done' ? 'passed' : c.state === 'todo' ? 'not yet' : c.state);
  const lead = mine.find((c) => c.state === 'bad' || c.state === 'stuck') ?? mine.find((c) => c.state === 'now') ?? mine.find((c) => c.state === 'warn') ?? mine.find((c) => c.part === 'tests' && c.state !== 'todo');
  const passed = mine.filter((c) => c.state === 'done').length;
  const fact = state === 'todo' || state === 'skipped' ? '' : lead ? (lead.part === 'tests' ? said(lead) : `${PART_TITLES[lead.part].toLowerCase()} ${said(lead)}`) : `${passed} of ${mine.length} passed`;
  const at = (lead ?? mine.find((c) => c.at))?.at;
  return { key: 'checks', title: 'Checks', state, fact, ...(at ? { at } : {}), detail: mine.map((c) => `${PART_TITLES[c.part]}: ${c.note ?? said(c)}`).join(' · ') };
}

/** The person's review of the PR: waiting, done, or never needed. */
function yoursStep(d: LanesInput): Pick<LaneStep, 'state' | 'fact'> {
  const pr = d.pr;
  if (pr?.state === 'merged') return pr.mergedBy === 'factory' ? { state: 'skipped', fact: 'not needed' } : { state: 'done', fact: 'approved' };
  if (FINISHED.includes(d.taskState)) return { state: 'skipped', fact: '' };
  if (d.taskState !== 'pr_open' || !pr || d.busy) return { state: 'todo', fact: '' };
  if (pr.waiting === 'needs_you') return { state: 'needs', fact: 'review' };
  if (pr.waiting === 'approved') return { state: 'done', fact: 'approved' };
  if (pr.waiting === 'auto_merging') return { state: 'skipped', fact: 'not needed' };
  return { state: 'todo', fact: '' };
}

export function taskLanes(d: LanesInput): TaskLanes {
  const { summary, stages } = d;
  const finished = FINISHED.includes(d.taskState);
  const stuck = d.taskState === 'stuck';
  const open = d.taskState === 'pr_open' && d.pr?.state !== 'merged';
  const main = (part: 'request' | 'plan' | 'approve' | 'build') => summary.main.find((s) => s.part === part)!;
  const stage = (id: 'merge' | 'watch') => stages.find((s) => s.id === id);

  // Each step with whether it sits right under the one before it, in the same column.
  const flow: (Omit<LaneStep, 'col'> & { under?: boolean })[] = [];
  const add = (s: Omit<LaneStep, 'col'> & { under?: boolean }) => flow.push(s);
  const run = (s: RunStep) => ({ state: s.state, fact: s.state === 'skipped' ? '' : s.fact, ...(s.at ? { at: s.at } : {}) });

  add({ key: 'request', title: 'Request', lane: 'you', ...run(main('request')) });
  add({ key: 'plan', title: 'Plan', lane: 'agent', under: true, ...run(main('plan')) });
  const approve = main('approve');
  // "By you" says nothing in your own lane: how long the plan waited does.
  const waited = /^(by )?you$/.test(approve.fact) && approve.durationMs !== undefined ? waitedText(approve.durationMs) : approve.fact;
  // A plan Masna started on its own (low risk, by the workflow) never waited for you.
  const alone = approve.state === 'done' && /started alone|factory/i.test(approve.fact);
  add({ key: 'approve', title: 'Approve', lane: 'you', ...run(approve), ...(alone ? { state: 'skipped' as const } : {}), fact: alone ? 'not needed' : approve.state === 'needs' ? 'the plan' : approve.state === 'skipped' ? '' : waited });

  const t = d.tests;
  if (t && t.phase !== 'none') {
    const n = t.cases.length || t.files.length;
    const what = t.cases.length ? 'test' : 'file';
    add({
      key: 'tests-first', title: 'Tests', lane: 'agent', under: true,
      state: t.phase === 'skipped' ? 'skipped' : 'done',
      fact: t.phase === 'skipped' ? 'none written' : t.phase === 'locked' ? `${n} locked` : `${plural(n, what)} written`,
    });
    if (d.taskState === 'test_review') add({ key: 'tests-approve', title: 'Approve tests', lane: 'you', state: 'needs', fact: 'the tests' });
    else if (d.testApproval && t.phase === 'locked') add({ key: 'tests-approve', title: 'Approve tests', lane: 'you', state: 'done', fact: '' });
  }
  const build = main('build');
  const afterTests = flow[flow.length - 1].key === 'tests-approve';
  // While the tests wait for you, the build has not started, whatever the task's stage says.
  add({ key: 'build', title: 'Build', lane: 'agent', under: afterTests, ...(d.taskState === 'test_review' ? { state: 'todo' as const, fact: '' } : run(build)) });

  const fixes = summary.loops.find((l) => l.kind === 'fix');
  const checks = checksStep(summary.checks, stuck);
  const fix: Omit<LaneStep, 'col' | 'lane'> | null = fixes
    ? { key: 'fix', title: 'Fix', state: fixes.stuck ? 'stuck' : fixes.live ? 'now' : 'done', fact: plural(fixes.count, 'round'), at: fixes.at }
    : null;
  if (fix) add({ ...fix, lane: 'agent', loop: Boolean(checks) });
  if (checks) add({ ...checks, lane: 'masna', under: Boolean(fix) });

  // The reviewer and, in a debate, the challenger who argues with it: one step, saying how the review ended.
  const reviews = (['review', 'challenge'] as const).flatMap((part) => summary.checks.filter((c) => c.part === part));
  if (reviews.length) {
    const last = reviews[reviews.length - 1];
    const at = [...reviews].reverse().find((c) => c.state !== 'todo' && c.state !== 'skipped') ?? reviews[0];
    let state = WORST.find((x) => reviews.some((c) => c.state === x)) ?? 'todo';
    if (state === 'done' && reviews.some((c) => c.state === 'todo')) state = 'now';
    const said = (c: Summary['checks'][number]) => c.note ?? (c.fact || LANE_WORDS[c.state]);
    add({
      key: 'review', title: 'Review', lane: 'agent', state,
      fact: state === 'todo' || state === 'skipped' ? '' : at === last || at.state !== 'done' ? said(at) : 'challenging',
      ...(at.at ? { at: at.at } : {}),
      ...(reviews.length > 1 ? { detail: reviews.map((c) => `${PART_TITLES[c.part]}: ${said(c)}`).join(' · ') } : {}),
    });
  }

  const prLoops = summary.loops.filter((l) => l.kind !== 'fix');
  if (prLoops.length) {
    const rounds = prLoops.reduce((n, l) => n + l.count, 0);
    add({
      key: 'pr-fix', lane: 'agent', loop: true,
      title: prLoops.length === 1 ? PR_LOOP_TITLE[prLoops[0].kind as keyof typeof PR_LOOP_TITLE] : 'PR fixes',
      state: prLoops.some((l) => l.stuck) ? 'stuck' : prLoops.some((l) => l.live) ? 'now' : 'done',
      fact: plural(rounds, 'round'),
      at: prLoops[prLoops.length - 1].at,
      detail: prLoops.map((l) => `${PR_LOOP_TITLE[l.kind as keyof typeof PR_LOOP_TITLE]}: ${plural(l.count, 'round')}`).join(' · '),
    });
  }
  const failing = open && !d.busy && d.pr?.waiting === 'ci_failing';
  add({ key: 'pr', title: 'PR', lane: 'masna', under: prLoops.length > 0, ...run(summary.pr), ...(failing ? { state: 'bad' as const, fact: 'CI failing' } : {}) });

  // The gate judges the PR once it is open; until it has, an open PR waits on it.
  const judged = Boolean(d.gateTier);
  const deciding = open && !d.busy && (d.pr?.waiting === 'pending' || !d.pr?.waiting);
  add({
    key: 'gate', title: 'Gate', lane: 'masna',
    state: deciding ? 'now' : judged ? 'done' : finished ? 'skipped' : 'todo',
    fact: deciding ? (judged ? 'waiting for checks' : 'deciding') : judged ? `${d.gateTier} risk` : '',
  });
  add({ key: 'yours', title: 'You', lane: 'you', ...yoursStep(d) });

  const merge = stage('merge');
  const merging = open && !d.busy && (d.pr?.waiting === 'approved' || d.pr?.waiting === 'auto_merging');
  add({
    key: 'merge', title: 'Merge', lane: 'masna',
    state: merging ? 'now' : merge?.state === 'done' ? 'done' : finished ? 'skipped' : 'todo',
    fact: merging ? 'merging' : merge?.state === 'done' ? (merge.fact === 'Masna' ? 'by Masna' : merge.fact === 'you' ? 'by you' : '') : '',
  });
  const watch = stage('watch');
  const watchState = watch?.state ?? 'todo';
  add({ key: 'watch', title: 'Watch', lane: 'masna', state: watchState === 'todo' && finished ? 'skipped' : watchState, fact: watchState === 'todo' || watchState === 'skipped' ? '' : (watch?.fact ?? '') });

  // A stuck task always shows where: the run's own steps say it best, else the stage it stopped on.
  if (stuck && !flow.some((s) => s.state === 'stuck')) {
    const at = stages.find((s) => s.state === 'stuck');
    const key = at ? STAGE_STEP[at.id] : undefined;
    const step = flow.find((s) => s.key === key) ?? flow.find((s) => s.key === 'review') ?? flow.find((s) => s.key === 'build')!;
    step.state = 'stuck';
    step.fact = step.fact || 'stuck';
  }

  let col = -1;
  const steps: LaneStep[] = flow.map(({ under, ...s }) => {
    if (!under) col++;
    return { ...s, col };
  });
  const passed = (s: LaneStep) => s.state !== 'todo' && s.state !== 'skipped';
  // A loop's fix is not on the way forward: the line runs past it, to the step it loops with.
  const way = steps.filter((s) => !s.loop);
  const links = way.slice(1).map((to, i) => ({ from: way[i].key, to: to.key, done: passed(way[i]) && passed(to) }));
  return { steps, cols: col + 1, links };
}

/** How long the plan waited for you: "57s", "2m", "1h 5m". */
function waitedText(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
}

/** A step's state in words, so colour and shape are never the only signal. */
export const LANE_WORDS: Record<StepState, string> = { done: 'done', now: 'now', needs: 'needs you', stuck: 'stuck', todo: 'not yet', warn: 'did not finish', bad: 'did not pass', skipped: 'skipped' };

/** "Checks: done, 179 passed, by Masna", for a tooltip and for screen readers. */
export function stepLabel(s: LaneStep): string {
  const who = s.lane === 'you' ? 'you' : s.lane === 'agent' ? 'agents' : 'Masna';
  return `${s.title}: ${LANE_WORDS[s.state]}${s.fact ? `, ${s.fact}` : ''}, by ${who}${s.detail ? ` (${s.detail})` : ''}`;
}

// ---------- Where it is drawn ----------

export type Point = [number, number];
export interface PlacedStep {
  key: LaneStepKey;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface LaneGeometry {
  width: number;
  height: number;
  laneHeight: number;
  boxes: PlacedStep[];
  lines: { points: Point[]; done: boolean }[];
  /** For each loop: the line up from the checked step to the fix, and the line back down. Each ends in an arrow. */
  loops: { up: [Point, Point]; down: [Point, Point] }[];
}

const LANE_H = 62;
const BOX_H = 38;
const BOX_TOP = 18;
const MIN_COL = 74;
const MAX_COL = 132;

/**
 * Boxes and lines for the room there is. Columns share the width, between a width that still fits
 * a step's name and one that does not look stretched; narrower than that, the map is wider than
 * its box and scrolls sideways.
 */
export function placeLanes(lanes: TaskLanes, room: number): LaneGeometry {
  const cw = Math.max(MIN_COL, Math.min(MAX_COL, Math.floor((Math.max(0, room) - 10) / Math.max(1, lanes.cols))));
  const at = (s: LaneStep): PlacedStep => ({ key: s.key, x: 6 + s.col * cw, y: LANES.indexOf(s.lane) * LANE_H + BOX_TOP, w: cw - 9, h: BOX_H });
  const boxes = lanes.steps.map(at);
  const box = (key: LaneStepKey) => boxes.find((b) => b.key === key)!;
  const lines = lanes.links.map(({ from, to, done }) => {
    const a = box(from);
    const b = box(to);
    // Straight down (or up) to a step in the same column; else out of the side, across, and in.
    if (a.x === b.x) {
      const x = a.x + a.w / 2;
      return { done, points: (a.y < b.y ? [[x, a.y + a.h], [x, b.y]] : [[x, a.y], [x, b.y + b.h]]) as Point[] };
    }
    const y1 = a.y + a.h / 2;
    const y2 = b.y + b.h / 2;
    const x1 = a.x + a.w;
    const mid = (x1 + b.x) / 2;
    return { done, points: (y1 === y2 ? [[x1, y1], [b.x, y2]] : [[x1, y1], [mid, y1], [mid, y2], [b.x, y2]]) as Point[] };
  });
  const loops = lanes.steps.flatMap((s, i) => {
    const next = lanes.steps[i + 1];
    if (!s.loop || !next || next.col !== s.col) return [];
    const top = box(s.key);
    const low = box(next.key);
    const y1 = top.y + top.h;
    const up = low.x + low.w * 0.34;
    const down = low.x + low.w * 0.66;
    return [{ up: [[up, low.y], [up, y1]] as [Point, Point], down: [[down, y1], [down, low.y]] as [Point, Point] }];
  });
  return { width: cw * lanes.cols + 8, height: LANE_H * LANES.length + 4, laneHeight: LANE_H, boxes, lines, loops };
}
