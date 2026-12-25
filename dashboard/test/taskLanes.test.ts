import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HistoryStep, RunPart, TaskState } from '@api/types.ts';
import { stagesFor } from '../lib/pipeline.ts';
import { runRounds, summaryOf } from '../lib/runRounds.ts';
import { placeLanes, stepLabel, taskLanes, type LanesInput, type LaneStepKey } from '../lib/taskLanes.ts';

let minute = 0;
const step = (part: RunPart | undefined, over: Partial<HistoryStep> = {}): HistoryStep => ({
  at: new Date(Date.UTC(2026, 0, 1, 10, minute++)).toISOString(), stage: 'build', kind: 'done', actor: 'Masna', text: 'x', links: [], ...(part ? { part } : {}), ...over,
});
const ran = (part: RunPart, fact = 'passed', over: Partial<HistoryStep> = {}) => step(part, { durationMs: 2000, fact, ...over });
const start = () => [step('request', { fact: 'dashboard', stage: 'request' }), ran('plan', '19 files', { stage: 'plan' }), step('approve', { fact: 'by you', stage: 'approve' }), step(undefined, { starts: 'build' }), ran('build', '25 files')];
const checked = () => [ran('tests', '179 passed'), ran('local-ci'), ran('visual'), ran('review', 'passed', { stage: 'review' }), ran('challenge', '12 agreed, 7 downgraded', { stage: 'challenge' })];

/** The lanes for a task with these steps (oldest first), as the task page builds them. */
function lanes(steps: HistoryStep[], state: TaskState, over: Partial<LanesInput> & { resumeState?: TaskState | null; prNumber?: number | null; mergedBy?: 'factory' | 'person' } = {}) {
  const { resumeState = null, prNumber = null, mergedBy, ...rest } = over;
  const history = [...steps].reverse();
  const task = { state, resumeState, fixGrant: 3, fixRounds: 0, prNumber, linearKey: null, approvedBy: 'me@x.io' };
  const stages = stagesFor({ ...task, mergedBy, history });
  const summary = summaryOf(runRounds({ history, task }), task);
  return taskLanes({ summary, stages, taskState: state, ...rest });
}
const by = (l: ReturnType<typeof taskLanes>, key: LaneStepKey) => l.steps.find((s) => s.key === key);
const said = (l: ReturnType<typeof taskLanes>) => l.steps.map((s) => `${s.key}:${s.state}`);

describe('task lanes', () => {
  it('puts each step in the lane of who does it, left to right, with its result', () => {
    const l = lanes([...start(), ...checked(), step('pr', { stage: 'pr' })], 'pr_open', {
      prNumber: 31, gateTier: 'high', pr: { state: 'open', waiting: 'needs_you' }, tests: { phase: 'locked', cases: Array(46).fill({ name: 't' }), files: [] },
    });
    assert.deepEqual(l.steps.map((s) => [s.key, s.lane, s.col]), [
      ['request', 'you', 0], ['plan', 'agent', 0], ['approve', 'you', 1], ['tests-first', 'agent', 1], ['build', 'agent', 2], ['checks', 'masna', 3],
      ['review', 'agent', 4], ['pr', 'masna', 5], ['gate', 'masna', 6], ['yours', 'you', 7], ['merge', 'masna', 8], ['watch', 'masna', 9],
    ]);
    assert.equal(l.cols, 10);
    assert.deepEqual(l.steps.map((s) => s.fact), ['dashboard', '19 files', '1m', '46 locked', '25 files', '179 passed', '12 agreed, 7 downgraded', '#31', 'high risk', 'review', '', '']);
    assert.equal(by(l, 'review')!.detail, 'Review: passed · Challenge: 12 agreed, 7 downgraded', 'the reviewer and the challenger are one step');
    assert.equal(by(l, 'yours')!.state, 'needs', 'the one step waiting for you');
    assert.deepEqual(l.steps.filter((s) => s.state === 'todo').map((s) => s.key), ['merge', 'watch']);
    assert.equal(by(l, 'checks')!.detail, 'Tests: 179 passed · Local CI: passed · Visual check: passed');
    assert.equal(stepLabel(by(l, 'gate')!), 'Gate: done, high risk, by Masna');
  });

  it('draws the way forward solid up to where the task is', () => {
    const l = lanes([...start(), ...checked(), step('pr', { stage: 'pr' })], 'pr_open', { prNumber: 31, gateTier: 'high', pr: { state: 'open', waiting: 'needs_you' } });
    assert.deepEqual(l.links.filter((x) => !x.done).map((x) => `${x.from}>${x.to}`), ['yours>merge', 'merge>watch']);
    assert.equal(l.links.length, l.steps.length - 1);
  });

  it('shows fix rounds as a count on one step that loops with the checks', () => {
    const l = lanes([...start(), ran('tests', '2 failed', { kind: 'info', result: 'bad' }), ran('fix'), ran('tests', '2 failed', { kind: 'info', result: 'bad' }), ran('fix'), ...checked()], 'reviewing');
    const fix = by(l, 'fix')!;
    assert.deepEqual([fix.fact, fix.loop, fix.lane, fix.state], ['2 rounds', true, 'agent', 'done']);
    assert.equal(fix.col, by(l, 'checks')!.col, 'the fix sits over the checks');
    assert.ok(!l.links.some((x) => x.from === 'fix' || x.to === 'fix'), 'the way forward runs past the loop');
    assert.equal(placeLanes(l, 900).loops.length, 1);
  });

  it('fills the step an agent works on, and leaves the rest not yet', () => {
    const l = lanes([...start().slice(0, 4), step('build', { kind: 'now' })], 'building');
    assert.deepEqual(said(l), ['request:done', 'plan:done', 'approve:done', 'build:now', 'checks:todo', 'review:todo', 'pr:todo', 'gate:todo', 'yours:todo', 'merge:todo', 'watch:todo']);
  });

  it('the review step is live while the challenger argues with a finished review', () => {
    const l = lanes([...start(), ran('tests'), ran('review', '2 findings', { stage: 'review' }), step('challenge', { kind: 'now', stage: 'challenge' })], 'reviewing');
    assert.deepEqual([by(l, 'review')!.state, by(l, 'review')!.fact], ['now', 'running']);
  });

  it('a plan Masna started alone never waited for you, and a check that stopped says so', () => {
    const steps = [step('request', { fact: 'dashboard', stage: 'request' }), ran('plan', '1 file', { stage: 'plan' }), step('approve', { fact: 'by the factory', stage: 'approve' }), step(undefined, { starts: 'build' }), ran('build', '1 file'), ran('tests', '30 passed'), ran('visual', 'stopped', { kind: 'info', result: 'warn' })];
    const l = lanes(steps, 'reviewing');
    assert.deepEqual([by(l, 'approve')!.state, by(l, 'approve')!.fact], ['skipped', 'not needed']);
    assert.deepEqual([by(l, 'checks')!.state, by(l, 'checks')!.fact], ['warn', 'visual check stopped']);
  });

  it('marks a plan that waits for you', () => {
    const l = lanes([step('request', { fact: 'dashboard', stage: 'request' }), ran('plan', '9 files', { stage: 'plan' }), step('approve', { kind: 'needs', current: true, stage: 'approve' })], 'plan_review');
    assert.deepEqual([by(l, 'approve')!.state, by(l, 'approve')!.fact], ['needs', 'the plan']);
    assert.equal(by(l, 'build')!.state, 'todo');
  });

  it('adds a step for you while tests written first wait for you', () => {
    const l = lanes(start().slice(0, 4), 'test_review', { tests: { phase: 'written', cases: [{ name: 'a' }, { name: 'b' }], files: [] } });
    assert.deepEqual(said(l).slice(2, 6), ['approve:done', 'tests-first:done', 'tests-approve:needs', 'build:todo']);
    assert.equal(by(l, 'tests-first')!.fact, '2 tests written');
    assert.equal(by(l, 'build')!.col, by(l, 'tests-approve')!.col, 'the build sits under your approval');
  });

  it('a stuck task shows where it stopped: the fix loop and the checks that fail', () => {
    const l = lanes([...start(), ran('tests', '2 failed', { kind: 'info', result: 'bad' }), ran('fix'), ran('tests', '2 failed', { kind: 'info', result: 'bad' })], 'stuck', { resumeState: 'fixing' });
    assert.deepEqual([by(l, 'fix')!.state, by(l, 'fix')!.fact], ['stuck', '1 round']);
    assert.deepEqual([by(l, 'checks')!.state, by(l, 'checks')!.fact], ['stuck', '2 failed']);
    assert.equal(by(l, 'review')?.state ?? 'todo', 'todo');
  });

  it('a stuck task with nothing failed is stuck on the stage it stopped at', () => {
    const l = lanes([step('request', { fact: 'dashboard', stage: 'request' })], 'stuck', { resumeState: 'planning' });
    assert.equal(by(l, 'plan')!.state, 'stuck');
    assert.equal(l.steps.filter((s) => s.state === 'stuck').length, 1);
  });

  it('a merged task is done to the end; your review is skipped when Masna merged it alone', () => {
    const steps = [...start(), ...checked(), step('pr', { stage: 'pr' }), step('merge', { stage: 'merge' })];
    const mine = lanes(steps, 'done', { prNumber: 28, mergedBy: 'person', gateTier: 'medium', pr: { state: 'merged', waiting: null, mergedBy: 'person' } });
    assert.deepEqual([by(mine, 'yours')!.state, by(mine, 'merge')!.state, by(mine, 'merge')!.fact, by(mine, 'watch')!.state], ['done', 'done', 'by you', 'skipped']);
    const alone = lanes(steps, 'done', { prNumber: 28, mergedBy: 'factory', gateTier: 'low', pr: { state: 'merged', waiting: null, mergedBy: 'factory' } });
    assert.deepEqual([by(alone, 'yours')!.state, by(alone, 'yours')!.fact, by(alone, 'merge')!.fact], ['skipped', 'not needed', 'by Masna']);
  });

  it('an open PR says what it waits on: the gate, failing CI, or the merge', () => {
    const steps = [...start(), ...checked(), step('pr', { stage: 'pr' })];
    const open = (waiting: 'pending' | 'ci_failing' | 'approved' | 'auto_merging' | null, gateTier: string | null = 'low') => lanes(steps, 'pr_open', { prNumber: 3, gateTier, pr: { state: 'open', waiting } });
    assert.deepEqual([by(open(null, null), 'gate')!.state, by(open(null, null), 'gate')!.fact], ['now', 'deciding']);
    assert.equal(by(open('pending'), 'gate')!.fact, 'waiting for checks');
    assert.deepEqual([by(open('ci_failing'), 'pr')!.state, by(open('ci_failing'), 'pr')!.fact], ['bad', 'CI failing']);
    assert.deepEqual([by(open('approved'), 'yours')!.state, by(open('approved'), 'merge')!.state], ['done', 'now']);
    assert.deepEqual([by(open('auto_merging'), 'yours')!.state, by(open('auto_merging'), 'merge')!.fact], ['skipped', 'merging']);
  });

  it('an open PR waits on nobody while an agent is at work on it', () => {
    const l = lanes([...start(), ...checked(), step('pr', { stage: 'pr' })], 'pr_open', { prNumber: 3, gateTier: 'high', pr: { state: 'open', waiting: 'needs_you' }, busy: true });
    assert.deepEqual([by(l, 'yours')!.state, by(l, 'gate')!.state], ['todo', 'done']);
  });

  it('counts what an open PR needed on one step over the PR', () => {
    const l = lanes([...start(), ...checked(), step('pr', { stage: 'pr' }), step(undefined, { starts: 'ci', kind: 'info' }), ran('fix'), ...checked(), step('pr', { stage: 'pr' }), step(undefined, { starts: 'ci', kind: 'info' }), ran('fix'), ...checked(), step('pr', { stage: 'pr' })], 'pr_open', { prNumber: 3, pr: { state: 'open', waiting: 'needs_you' } });
    const fix = by(l, 'pr-fix')!;
    assert.deepEqual([fix.title, fix.fact, fix.col === by(l, 'pr')!.col], ['Fix CI', '2 rounds', true]);
  });

  it('a cancelled task leaves what never ran as skipped', () => {
    const l = lanes(start().slice(0, 2), 'cancelled');
    assert.deepEqual(said(l), ['request:done', 'plan:done', 'approve:skipped', 'build:skipped', 'pr:skipped', 'gate:skipped', 'yours:skipped', 'merge:skipped', 'watch:skipped']);
    assert.ok(l.links.slice(1).every((x) => !x.done));
  });
});

describe('placing the lanes', () => {
  const l = lanes([...start(), ...checked(), step('pr', { stage: 'pr' })], 'pr_open', { prNumber: 31, gateTier: 'high', pr: { state: 'open', waiting: 'needs_you' } });

  it('shares the room between the columns, within limits', () => {
    assert.equal(placeLanes(l, 100 * l.cols + 10).width, 100 * l.cols + 8);
    assert.equal(placeLanes(l, 3000).boxes[0].w, 132 - 9, 'no wider than a step needs');
    assert.ok(placeLanes(l, 400).width > 400, 'too narrow: it scrolls sideways instead of shrinking the names away');
  });

  it('keeps every box apart and in its lane', () => {
    const g = placeLanes(l, 900);
    for (const a of g.boxes) for (const b of g.boxes) if (a !== b) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.key} overlaps ${b.key}`);
    const y = (key: LaneStepKey) => g.boxes.find((b) => b.key === key)!.y;
    assert.ok(y('request') < y('plan') && y('plan') < y('checks'));
    assert.equal(y('request'), y('yours'));
    assert.ok(g.boxes.every((b) => b.y + b.h <= g.height && b.x + b.w <= g.width));
  });

  it('joins a step to the one under it with a straight line, and to the next column through a bend', () => {
    const g = placeLanes(l, 900);
    assert.equal(g.lines[0].points.length, 2, 'request down to plan');
    assert.equal(g.lines[0].points[0][0], g.lines[0].points[1][0]);
    assert.equal(g.lines[1].points.length, 4, 'plan across and up to approve');
    assert.equal(g.lines.length, l.links.length);
  });
});
