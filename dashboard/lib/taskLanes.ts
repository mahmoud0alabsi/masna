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
  | 'request' | 'plan' | 'approve' | 'tests-first' | 'tests-approve' | 'build' | 'fix' | 'checks' | 'review' | 'challenge'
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
  /** The workflow has planning off: Plan and Approve show only if they happened. */
  planOff?: boolean;
  /** The workflow asks the person to approve the tests written first. */
  testApproval?: boolean;
  /** An agent or a check is at work on the open PR, so for now it waits on nobody. */
  busy?: boolean;
  /** Paused with no agent left running. */
  paused?: boolean;
  /** How many findings the reviewers left on the task, for a review that passed with notes. */
  findings?: number;
  /** How long the run going on now has taken so far ("3m 40s"), for the step it belongs to. */
  runningFor?: string;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const FINISHED: TaskState[] = ['done', 'cancelled'];
const MASNA_CHECKS = ['tests', 'local-ci', 'visual'] as const;
/** A summed step takes the state that most needs saying. */
const WORST: StepState[] = ['stuck', 'now', 'needs', 'bad', 'warn', 'done', 'todo', 'skipped'];
const PR_LOOP_TITLE = { conflict: 'Conflicts', ci: 'Fix CI', comments: 'Fix comments' } as const;
/** The stage a stuck task stopped on, as a step of the lanes. */
const STAGE_STEP: Record<string, LaneStepKey> = {
  request: 'plan', plan: 'plan', approve: 'approve', build: 'build', 'local-ci': 'checks', review: 'review', challenge: 'challenge', pr: 'pr', 'pr-fixes': 'pr', 'ci-fixes': 'pr', merge: 'merge', watch: 'watch',
};

/** The checks Masna runs itself (tests, local CI, the visual check) as one step. */
function checksStep(checks: Summary['checks'], stuck: boolean, paused: boolean): Omit<LaneStep, 'lane' | 'col'> | null {
  const mine = checks.filter((c) => (MASNA_CHECKS as readonly string[]).includes(c.part));
  if (!mine.length) return null;
  let state = WORST.find((s) => mine.some((c) => c.state === s)) ?? 'todo';
  // Some ran and some have not: it is in the middle of them.
  if (state === 'done' && mine.some((c) => c.state === 'todo')) state = paused ? 'needs' : 'now';
  if (state === 'bad' && stuck) state = 'stuck';
  const said = (c: RunStep) => c.fact || (c.state === 'done' ? 'passed' : c.state === 'todo' ? 'not yet' : c.state);
  // The step's own line is short ("179 pass", "2 fail"); the tooltip keeps the full words.
  const short = (c: RunStep) => said(c).replace(/^(\d+) passed\b/, '$1 pass').replace(/^(\d+) failed\b/, '$1 fail');
  const lead = mine.find((c) => c.state === 'bad' || c.state === 'stuck') ?? mine.find((c) => c.state === 'now') ?? mine.find((c) => c.state === 'warn') ?? mine.find((c) => c.part === 'tests' && c.state !== 'todo' && c.state !== 'skipped');
  const passed = mine.filter((c) => c.state === 'done').length;
  const ran = mine.filter((c) => c.state !== 'skipped').length;
  const why = mine.find((c) => c.state === 'skipped' && c.fact)?.fact;
  const fact = state === 'skipped' ? (why ? `skipped, ${why.replace(/^the command ran no tests$/, 'no tests ran')}` : '') : state === 'todo' ? '' : lead ? (lead.part === 'tests' ? short(lead) : `${PART_TITLES[lead.part].toLowerCase()} ${said(lead)}`) : `${passed} of ${ran} passed`;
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
  const happened = (s: RunStep) => s.state !== 'todo' && s.state !== 'skipped';
  if (!d.planOff || happened(main('plan'))) add({ key: 'plan', title: 'Plan', lane: 'agent', under: true, ...run(main('plan')) });
  const approve = main('approve');
  // "By you" says nothing in your own lane: how long the plan waited does.
  const waited = /^(by )?you$/.test(approve.fact) && approve.durationMs !== undefined ? waitedText(approve.durationMs) : approve.fact;
  // A plan Masna started on its own (low risk, by the workflow) never waited for you.
  const alone = approve.state === 'done' && /started alone|factory/i.test(approve.fact);
  if (!d.planOff || happened(approve)) add({ key: 'approve', title: 'Approve', lane: 'you', ...run(approve), ...(alone ? { state: 'skipped' as const } : {}), fact: alone ? 'not needed' : approve.state === 'needs' ? 'the plan' : approve.state === 'skipped' ? '' : waited });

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
  const checks = checksStep(summary.checks, stuck, Boolean(d.paused));
  const fix: Omit<LaneStep, 'col' | 'lane'> | null = fixes
    ? { key: 'fix', title: 'Fix', state: fixes.stuck ? 'stuck' : fixes.live ? 'now' : 'done', fact: plural(fixes.count, 'round'), at: fixes.at }
    : null;
  if (fix) add({ ...fix, lane: 'agent', loop: Boolean(checks) });
  if (checks) add({ ...checks, lane: 'masna', under: Boolean(fix) });

  // The reviewer, then (in a debate) the challenger who argues with its findings: a step each, each with its own result.
  for (const part of ['review', 'challenge'] as const) {
    const c = summary.checks.find((x) => x.part === part);
    if (!c) continue;
    const said = c.note ?? (c.fact || LANE_WORDS[c.state]);
    const quiet = c.state === 'todo' || c.state === 'skipped';
    const found = part === 'review' && c.state === 'done' && said === 'passed' && d.findings ? plural(d.findings, 'finding') : null;
    const short = quiet ? '' : part === 'challenge' ? challengeFact(said) : (found ?? said);
    add({
      key: part, title: PART_TITLES[part], lane: 'agent', state: c.state, fact: short,
      ...(c.at ? { at: c.at } : {}),
      ...(!quiet && short !== said ? { detail: found ? `${said}, ${found}` : said } : {}),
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

  // The step an agent or a check is on says how long it has been at it.
  if (d.runningFor) for (const s of flow) if (s.state === 'now' && s.fact === 'running') s.fact = d.runningFor;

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

/** The challenger's result in fewer letters: "12 agreed, 7 downgraded" as "12 agreed, 7 lower". */
export function challengeFact(fact: string): string {
  return fact.replace(/\bdowngraded\b/g, 'lower');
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
  /** Space on each side of the words inside the box. */
  pad: number;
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
/** Space inside a box on each side of its words, and between two columns: as drawn, and drawn tight when the room is short. */
const SPACING = [{ pad: 8, gap: 9 }, { pad: 6, gap: 6 }] as const;
const MIN_COL = 54;
const MAX_COL = 132;

/** How wide a step's name or its result is drawn, in pixels. */
export type Measure = (text: string, kind: 'title' | 'fact') => number;
/** Close enough without a browser: the name in the text face at 12.5px, the result in the mono face at 10px. */
export const estimateText: Measure = (text, kind) => Math.ceil(text.length * (kind === 'title' ? 7 : 6.05));

/** The small line under a step's name. */
export const factText = (s: Pick<LaneStep, 'fact' | 'state'>) => s.fact || (s.state === 'skipped' ? 'skipped' : '');

/**
 * Boxes and lines for the room there is. Each column is at least as wide as its longest name or
 * result, so nothing is cut; room left over is shared so that columns come out equal where they
 * can, up to a width that does not look stretched. Short of room, the boxes are drawn tighter
 * first; only when the words themselves need more than the room is the map wider than its box,
 * and it scrolls sideways.
 */
export function placeLanes(lanes: TaskLanes, room: number, measure: Measure = estimateText): LaneGeometry {
  const words = Array.from({ length: lanes.cols }, (_, col) =>
    Math.max(0, ...lanes.steps.filter((s) => s.col === col).map((s) => Math.ceil(Math.max(measure(s.title, 'title'), measure(factText(s), 'fact'))))),
  );
  const space = Math.max(0, room) - 10;
  const needs = (sp: (typeof SPACING)[number]) => words.map((w) => Math.max(MIN_COL, w + 2 * sp.pad + sp.gap));
  const sum = (xs: number[]) => xs.reduce((n, x) => n + x, 0);
  const sp = sum(needs(SPACING[0])) <= space ? SPACING[0] : SPACING[1];
  const need = needs(sp);
  // The widest equal column the room allows; a column that needs more keeps what it needs.
  const fits = (w: number) => sum(need.map((x) => Math.max(x, w))) <= space;
  let cw = MIN_COL;
  while (cw < MAX_COL && fits(cw + 1)) cw++;
  const widths = need.map((x) => Math.max(x, cw));
  const lefts = widths.map((_, i) => 6 + sum(widths.slice(0, i)));
  const total = sum(widths);
  const at = (s: LaneStep): PlacedStep => ({ key: s.key, x: lefts[s.col], y: LANES.indexOf(s.lane) * LANE_H + BOX_TOP, w: widths[s.col] - sp.gap, h: BOX_H, pad: sp.pad });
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
  return { width: total + 8, height: LANE_H * LANES.length + 4, laneHeight: LANE_H, boxes, lines, loops };
}
