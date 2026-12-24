import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HistoryStep, RunPart } from '@api/types.ts';
import { runRounds, summaryOf, type RunInput } from '../lib/runRounds.ts';

let minute = 0;
const step = (part: RunPart | undefined, over: Partial<HistoryStep> = {}): HistoryStep => ({
  at: new Date(Date.UTC(2026, 0, 1, 10, minute++)).toISOString(), stage: 'build', kind: 'done', actor: 'Factory', text: 'x', links: [], ...(part ? { part } : {}), ...over,
});
const ran = (part: RunPart, over: Partial<HistoryStep> = {}) => step(part, { durationMs: 2000, fact: 'passed', ...over });
const checks = () => [ran('tests'), ran('review')];
const first = () => [step('request', { fact: 'dashboard' }), ran('plan'), step('approve'), step(undefined, { starts: 'build' }), ran('build'), ...checks()];
/** The API sends the newest first. */
const input = (steps: HistoryStep[], task: Partial<RunInput['task']> = {}): RunInput => ({
  history: [...steps].reverse(),
  task: { state: 'done', resumeState: null, fixGrant: 2, prNumber: 7, ...task },
});
const parts = (r: { steps: { part: RunPart; state: string }[] }) => r.steps.map((s) => `${s.part}:${s.state}`);

describe('run rounds', () => {
  it('a fix after the checks, and a PR conflict, each start a new round', () => {
    const rounds = runRounds(
      input([
        ...first(),
        step('review', { kind: 'info', result: 'bad', fact: '1 blocking' }),
        ran('fix'),
        ...checks(),
        step('pr'),
        step(undefined, { starts: 'conflict', kind: 'info' }),
        ran('conflicts'),
        ...checks(),
        step('pr'),
        step('merge'),
      ]),
    );
    assert.deepEqual(rounds.map((r) => r.title), ['First build', 'Fix, round 1 of 2', 'Conflict, try 1']);
    assert.equal(rounds[1].back, 'Sent back: review found 1 blocking');
    assert.deepEqual(parts(rounds[2]), ['conflicts:done', 'tests:done', 'review:done', 'pr:done']);
    const s = summaryOf(rounds, input([]).task);
    assert.equal(s.checkRounds, 3);
    assert.deepEqual(s.loops.map((l) => [l.kind, l.count, l.live]), [['fix', 1, false], ['conflict', 1, false]]);
    assert.equal(s.checks.find((c) => c.part === 'review')!.note, 'failed once');
  });

  it('times a review as the sum of its reviewers', () => {
    const [round] = runRounds(input([...first(), ran('review', { durationMs: 3000 })]));
    assert.equal(round.steps.find((s) => s.part === 'review')!.durationMs, 5000);
  });

  it('keeps one result per step, and says when it took another try', () => {
    const [round] = runRounds(input([...first(), ran('visual', { kind: 'info', result: 'warn', fact: 'stopped' }), ran('visual')]));
    assert.deepEqual(round.steps.filter((s) => s.part === 'visual').map((s) => s.fact), ['passed on try 2']);
  });

  it('while a fix round runs, shows where it is and what it still has to run', () => {
    const rounds = runRounds(input([...first(), ran('fix'), ran('tests'), step('review', { kind: 'now' })], { state: 'reviewing', prNumber: null }));
    assert.equal(rounds[1].live, true);
    assert.deepEqual(parts(rounds[1]), ['fix:done', 'tests:done', 'review:now']);
    assert.equal(summaryOf(rounds, input([], { state: 'reviewing' }).task).loops[0].live, false, 'the fix is done: the checks run now');
  });

  it('a first build under way shows the checks ahead, and a stuck task where it stopped', () => {
    const building = runRounds({ ...input([step('request'), ran('plan'), step('approve'), ran('build', { kind: 'now' })], { state: 'building' }), settings: { review: 'debate', localCi: true } as RunInput['settings'] });
    assert.deepEqual(parts(building[0]).slice(3), ['build:now', 'tests:todo', 'local-ci:todo', 'review:todo', 'challenge:todo']);
    const stuck = runRounds(input([...first(), step('review', { result: 'bad', fact: '2 blocking' }), step(undefined, { kind: 'stuck' })], { state: 'stuck', resumeState: 'reviewing' }));
    assert.equal(stuck[0].steps.find((s) => s.part === 'review')!.state, 'stuck');
  });
});
