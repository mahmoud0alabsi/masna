import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ProjectSummary } from '@api/types.ts';
import { liveText, nowText, projectStatus, runsText, sortProjects } from '../lib/projects.ts';

const NOW = Date.parse('2026-12-13T12:00:00Z');
const base: ProjectSummary = {
  id: 'p', repo: 'o/p', mode: 'enforce', pipeline: true, tiersOn: [], killed: false,
  signals: { running: 0, needsYou: 0, brokeMain: 0 }, now: [], week: { merged: 0, mergedByFactory: 0, spendUsd: 0 }, daily: [],
};
const mk = (o: Partial<ProjectSummary>): ProjectSummary => ({ ...base, ...o });
const sig = (o: Partial<ProjectSummary['signals']>) => ({ ...base.signals, ...o });
const task = (kind: ProjectSummary['now'][number]['kind'], taskId: number) => ({ kind, taskId, since: '2026-12-13T11:00:00Z' });

describe('project status', () => {
  it('ranks broken main, waiting PRs, approvals and stuck tasks as needing a person', () => {
    assert.deepEqual(projectStatus(mk({ signals: sig({ brokeMain: 1, needsYou: 3 }) })), { tone: 'stuck', label: 'Main is broken', rank: 0 });
    assert.deepEqual(projectStatus(mk({ signals: sig({ needsYou: 9 }) })), { tone: 'needs', label: '9 PRs need you', rank: 0 });
    assert.deepEqual(projectStatus(mk({ signals: sig({ needsYou: 1 }) })), { tone: 'needs', label: '1 PR needs you', rank: 0 });
    assert.deepEqual(projectStatus(mk({ now: [task('awaiting_approval', 4)] })), { tone: 'needs', label: 'Task #4 waits for your approval', rank: 0 });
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
    assert.equal(projectStatus(mk({ killed: true, killScope: 'env' })).label, 'Stopped by FACTORY_KILL_SWITCH');
    assert.equal(projectStatus(mk({ killed: true, killScope: 'project' })).label, 'Stopped, kill switch on');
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
  });
});
