import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ProjectSummary } from '@api/types.ts';
import { factoryLive, isFresh, lastActivity, liveText, nowText, projectMarks, projectStatus, runsText, shownProjects, sortProjects } from '../lib/projects.ts';

const NOW = Date.parse('2026-12-13T12:00:00Z');
const base: ProjectSummary = {
  id: 'p', repo: 'o/p', mode: 'enforce', pipeline: true, tiersOn: [], killed: false, lastPollAt: '2026-12-13T11:59:00Z', lastPollOk: true,
  signals: { running: 0, needsYou: 0, brokeMain: 0 }, now: [], week: { merged: 0, mergedByFactory: 0, spendUsd: 0 }, daily: [],
};
const mk = (o: Partial<ProjectSummary>): ProjectSummary => ({ ...base, ...o });
const sig = (o: Partial<ProjectSummary['signals']>) => ({ ...base.signals, ...o });
const task = (kind: ProjectSummary['now'][number]['kind'], taskId: number) => ({ kind, taskId, num: taskId, since: '2026-12-13T11:00:00Z' });

describe('project status', () => {
  it('ranks broken main, waiting PRs, approvals and stuck tasks as needing a person', () => {
    assert.deepEqual(projectStatus(mk({ signals: sig({ brokeMain: 1, needsYou: 3 }) })), { tone: 'stuck', label: 'Main is broken', rank: 0 });
    assert.deepEqual(projectStatus(mk({ signals: sig({ needsYou: 9 }) })), { tone: 'needs', label: '9 need you', rank: 0 });
    assert.deepEqual(projectStatus(mk({ signals: sig({ needsYou: 1 }) })), { tone: 'needs', label: '1 needs you', rank: 0 });
    assert.deepEqual(projectStatus(mk({ now: [task('awaiting_approval', 4)] })), { tone: 'needs', label: 'Task #4 waits for your approval', rank: 0 });
    // The engine's count includes the waiting plan: one thing waits, and the label names it.
    assert.deepEqual(projectStatus(mk({ signals: sig({ needsYou: 1 }), now: [task('awaiting_approval', 4)] })), { tone: 'needs', label: 'Task #4 waits for your approval', rank: 0 });
    assert.deepEqual(projectStatus(mk({ signals: sig({ needsYou: 2 }), now: [task('awaiting_approval', 4)] })), { tone: 'needs', label: '2 need you', rank: 0 });
    assert.deepEqual(projectStatus(mk({ now: [task('stuck', 7)] })), { tone: 'stuck', label: 'Task #7 is stuck', rank: 0 });
  });
  it('says working when an agent or a gate job runs, else all clear', () => {
    assert.deepEqual(projectStatus(mk({ now: [task('building', 2)] })), { tone: 'working', label: 'Working', rank: 1 });
    assert.deepEqual(projectStatus(mk({ signals: sig({ running: 2 }) })), { tone: 'working', label: 'Working', rank: 1 });
    assert.deepEqual(projectStatus(mk({})), { tone: 'done', label: 'All clear', rank: 2 });
  });
  it('a stopped project says how it was stopped and sorts last', () => {
    const stopped = mk({ killed: true, killScope: 'project', killedAt: '2026-12-13T09:04:00Z', signals: sig({ needsYou: 2 }) });
    assert.deepEqual(projectStatus(stopped), { tone: 'stuck', label: 'Stopped, kill switch on since 09:04', rank: 3 });
    assert.equal(projectStatus(mk({ killed: true, killScope: 'global' })).label, 'Stopped for all projects');
    assert.equal(projectStatus(mk({ killed: true, killScope: 'env' })).label, 'Stopped by MASNA_KILL_SWITCH');
    assert.equal(projectStatus(mk({ killed: true, killScope: 'project' })).label, 'Stopped, kill switch on');
  });
  it('only an enforce project is stopped by the kill switch; advisory and observe keep judging', () => {
    const adv = mk({ mode: 'advisory', killed: true, killScope: 'env', signals: sig({ brokeMain: 1 }) });
    assert.deepEqual(projectStatus(adv), { tone: 'stuck', label: 'Main is broken', rank: 0 });
    assert.equal(projectStatus(mk({ mode: 'observe', killed: true, killScope: 'global' })).label, 'All clear');
  });
  it('a project GitHub was never checked for is not all clear, and a failed check needs a person', () => {
    assert.deepEqual(projectStatus(mk({ lastPollAt: undefined, lastPollOk: undefined })), { tone: 'idle', label: 'Not checked yet', rank: 2 });
    assert.deepEqual(projectStatus(mk({ lastPollOk: false })), { tone: 'stuck', label: 'GitHub check failed', rank: 0 });
    assert.equal(projectStatus(mk({ lastPollOk: false, signals: sig({ brokeMain: 1 }) })).label, 'Main is broken');
  });
  it('says how a project runs', () => {
    assert.equal(runsText(mk({ tiersOn: ['low'] })), 'Enforce · auto-merges low risk');
    assert.equal(runsText(mk({ tiersOn: ['low', 'medium'] })), 'Enforce · auto-merges low and medium risk');
    assert.equal(runsText(mk({})), 'Enforce · every PR needs a person');
    assert.equal(runsText(mk({ mode: 'advisory' })), 'Advisory · comments only');
    assert.equal(runsText(mk({ mode: 'observe' })), 'Observe · records only');
  });
  it('says what a project is doing now', () => {
    assert.equal(nowText(mk({}), NOW), 'Idle');
    assert.equal(nowText(mk({ signals: sig({ running: 2 }) }), NOW), 'Running 2 gate jobs');
    assert.equal(nowText(mk({ signals: sig({ running: 1 }) }), NOW), 'Running 1 gate job');
    assert.equal(nowText(mk({ now: [task('building', 12)] }), NOW), 'Building task #12');
    assert.equal(nowText(mk({ now: [task('awaiting_approval', 4), task('building', 5), task('planning', 6)] }), NOW), 'Waiting for your approval on task #4 · +2 more');
  });
  it('sorts by urgency, then name, with stopped projects last', () => {
    const ps = [
      mk({ id: 'c' }),
      mk({ id: 'z', killed: true, killScope: 'global', signals: sig({ needsYou: 5 }) }),
      mk({ id: 'b', now: [task('building', 1)] }),
      mk({ id: 'a', signals: sig({ needsYou: 1 }) }),
      mk({ id: 'd' }),
    ];
    assert.deepEqual(sortProjects(ps).map((p) => p.id), ['a', 'b', 'c', 'd', 'z']);
  });
  it('says when GitHub was last checked', () => {
    assert.equal(liveText(undefined, NOW), 'Not checked yet');
    assert.equal(liveText(new Date(NOW - 40_000).toISOString(), NOW), 'GitHub checked just now');
    assert.equal(liveText(new Date(NOW - 4 * 60_000).toISOString(), NOW), 'GitHub checked 4 min ago');
    assert.equal(liveText(new Date(NOW - 4 * 60_000).toISOString(), NOW, false), 'GitHub check failed 4 min ago');
  });
  it('a check is fresh within two and a half poll intervals, and never under two minutes', () => {
    const at = (s: number) => new Date(NOW - s * 1000).toISOString();
    assert.equal(isFresh(undefined, NOW, 60), false);
    assert.equal(isFresh(at(100), NOW, undefined), true);
    assert.equal(isFresh(at(130), NOW, 60), true);
    assert.equal(isFresh(at(160), NOW, 60), false);
    assert.equal(isFresh(at(600), NOW, 300), true);
    assert.equal(isFresh(at(800), NOW, 300), false);
  });
  it('sums up GitHub checks for the header: a failure wins, then the newest check', () => {
    const at = (m: number) => new Date(NOW - m * 60_000).toISOString();
    assert.equal(factoryLive([], NOW), null);
    assert.deepEqual(factoryLive([mk({ lastPollAt: undefined, lastPollOk: undefined })], NOW), { tone: 'idle', pulse: false, label: 'Not checked yet' });
    assert.deepEqual(factoryLive([mk({ lastPollAt: at(5) }), mk({ lastPollAt: at(1) })], NOW), { tone: 'working', pulse: true, label: 'GitHub checked 1 min ago' });
    assert.deepEqual(factoryLive([mk({ lastPollAt: at(10), pollEverySec: 60 })], NOW), { tone: 'idle', pulse: false, label: 'GitHub checked 10 min ago' });
    assert.deepEqual(factoryLive([mk({ id: 'a', lastPollAt: at(1) }), mk({ id: 'b', lastPollAt: at(1), lastPollOk: false })], NOW), { tone: 'stuck', pulse: false, label: 'GitHub check failed for b' });
    assert.equal(factoryLive([mk({ id: 'a', lastPollOk: false }), mk({ id: 'b', lastPollOk: false })], NOW)!.label, 'GitHub check failed for 2 projects');
  });
});

describe('a project row on the all-projects Inbox', () => {
  it('has no marks when nothing is to say', () => {
    assert.deepEqual(projectMarks(mk({})), []);
  });
  it('says what is broken first, then what waits, what runs and what is off', () => {
    const p = mk({ signals: sig({ brokeMain: 1, needsYou: 2, running: 1 }), lastPollOk: false, now: [task('building', 3), task('awaiting_approval', 4), task('planning', 5)], pipeline: false });
    assert.deepEqual(projectMarks(p, { setupProblem: true }), [
      { tone: 'bad', text: 'Main is broken' },
      { tone: 'bad', text: 'GitHub check failed' },
      { tone: 'you', text: '2 need you' },
      { tone: 'agent', text: '2 running' },
      { tone: 'you', text: 'Setup unfinished' },
      { tone: 'off', text: 'Tasks off' },
    ]);
    assert.deepEqual(projectMarks(mk({ signals: sig({ needsYou: 1 }) })), [{ tone: 'you', text: '1 needs you' }]);
  });
  it('says Judging when only gate jobs run, and a stopped merge only where the project enforces', () => {
    assert.deepEqual(projectMarks(mk({ signals: sig({ running: 2 }) })), [{ tone: 'masna', text: 'Judging' }]);
    assert.deepEqual(projectMarks(mk({ killed: true })), [{ tone: 'bad', text: 'Auto-merging stopped' }]);
    assert.deepEqual(projectMarks(mk({ killed: true, mode: 'advisory' })), []);
  });
  it('takes the newest change of a project as its last activity', () => {
    const src = (project: string, tasks: string[], items: string[]) => ({ project, tasks: tasks.map((updatedAt) => ({ updatedAt })), view: { items: items.map((updatedAt) => ({ updatedAt })) } });
    assert.deepEqual(lastActivity([src('a', ['2026-12-10T00:00:00Z', '2026-12-12T00:00:00Z'], ['2026-12-11T00:00:00Z']), src('b', [], ['2026-12-01T00:00:00Z']), src('c', [], [])]), {
      a: '2026-12-12T00:00:00Z',
      b: '2026-12-01T00:00:00Z',
    });
  });
  it('holds rows back only above the limit, until the list is opened', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    assert.deepEqual(shownProjects(ids, undefined, false), { rows: ids, more: 0 });
    assert.deepEqual(shownProjects(ids, 4, false), { rows: ['a', 'b', 'c', 'd'], more: 2 });
    assert.deepEqual(shownProjects(ids, 4, true), { rows: ids, more: 0 });
    assert.deepEqual(shownProjects(ids.slice(0, 4), 4, false), { rows: ['a', 'b', 'c', 'd'], more: 0 });
  });
});
