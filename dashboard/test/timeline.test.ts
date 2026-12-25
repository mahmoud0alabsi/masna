import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HistoryStep } from '@api/types.ts';
import { lastDuration, stepDuration, timelineGroups, timer, waitText } from '../lib/timeline.ts';

const t = (hms: string) => `2026-12-18T${hms}Z`;
const s = (at: string, text: string, o: Partial<HistoryStep> = {}): HistoryStep => ({ at: t(at), stage: 'build', kind: 'done', actor: 'Factory', text, links: [], ...o });

// Task #7's shape, oldest first; the API sends it newest first.
const story: HistoryStep[] = [
  s('16:46:50', 'Request received from the dashboard', { stage: 'request' }),
  s('16:46:53', 'Planning started', { kind: 'info', quiet: true }),
  s('16:48:03', 'Plan written, touching 5 files', { stage: 'plan' }),
  s('16:50:02', 'Plan approved', { actor: 'You', icon: 'person' }),
  s('16:52:11', 'Building started', { kind: 'info', quiet: true, starts: 'build' }),
  s('16:53:00', 'Built, changing 5 files', { durationMs: 19_000 }),
  s('16:53:04', 'Local CI did not run', { stage: 'local-ci', kind: 'info', icon: 'warn', chip: 'Local CI' }),
  s('16:53:36', 'Pull request #20 opened', { stage: 'pr', icon: 'pr' }),
  s('17:18:47', 'PR #20 conflicts with the default branch', { stage: 'pr', kind: 'info', icon: 'conflict', starts: 'conflict' }),
  s('17:20:07', 'Local CI passed: check', { stage: 'local-ci', chip: 'Local CI', durationMs: 50_000 }),
  s('17:20:38', 'PR #20 updated', { stage: 'pr', icon: 'pr' }),
  s('17:21:40', 'PR #20 conflicts with the default branch', { stage: 'pr', kind: 'info', icon: 'conflict', starts: 'conflict' }),
  s('17:22:09', 'Running your CI locally', { stage: 'local-ci', kind: 'now', chip: 'Local CI' }),
];
const api = (steps: HistoryStep[]) => [...steps].reverse();

describe('timeline rounds', () => {
  it('cuts the steps into the request, the first build and one round per conflict', () => {
    const g = timelineGroups(api(story));
    assert.deepEqual(g.map((x) => x.title), ['Request and plan', 'Round 1 · First build', 'Round 2 · PR conflicted', 'Round 3 · PR conflicted again']);
    assert.deepEqual(g.map((x) => x.outcome.text), ['Approved by you', 'PR opened, 1 warning', 'PR updated', 'Running']);
    assert.deepEqual(g.map((x) => x.live), [false, false, false, true]);
    assert.equal(g[1].summary, 'Built, changing 5 files. Local CI did not run. Pull request #20 opened.');
  });

  it('hides routine steps under Key steps without losing where a round starts', () => {
    const g = timelineGroups(api(story), { hideQuiet: true });
    assert.equal(g[1].title, 'Round 1 · First build');
    assert.ok(g.every((x) => x.rows.every((r) => !r.step.quiet)));
  });

  it('leaves out the step on top that says where the task is now', () => {
    const g = timelineGroups([{ ...s('17:30:00', 'Building', { kind: 'now' }), current: true }, ...api(story.slice(0, 3))]);
    assert.equal(g.length, 1);
    assert.equal(g[0].rows.length, 3);
  });

  it('folds the same failure again into its newest time', () => {
    const fail = (at: string) => s(at, 'Attempt 1 failed, trying again', { kind: 'info', icon: 'retry', note: 'Not logged in' });
    const g = timelineGroups(api([s('12:27:59', 'CI failed on GitHub', { kind: 'info', icon: 'ci', starts: 'ci' }), fail('12:28:05'), s('12:29:10', 'Stuck', { kind: 'stuck' }), fail('12:33:41')]));
    assert.deepEqual(g[0].rows.map((r) => [r.step.at, r.repeats]), [[t('12:27:59'), []], [t('12:29:10'), []], [t('12:33:41'), [t('12:28:05')]]]);
    assert.equal(g[0].title, 'Round 1 · CI failed on GitHub');
  });

  it('says the round waits for you while the plan does', () => {
    const g = timelineGroups([{ ...s('16:49:00', 'Waiting for a person to approve the plan', { kind: 'needs', stage: 'approve' }), current: true }, ...api(story.slice(0, 3))]);
    assert.deepEqual([g[0].outcome.text, g[0].live], ['Waiting for you', true]);
  });

  it('says what a stuck or cancelled round ended with', () => {
    assert.equal(timelineGroups(api([s('08:31:14', 'Building started', { starts: 'build' }), s('08:32:44', 'Stuck: fix limit', { kind: 'stuck' })]))[0].outcome.text, 'Stuck');
    assert.equal(timelineGroups(api([s('08:31:14', 'Cancelled', { kind: 'info' })]))[0].outcome.text, 'Cancelled');
  });
});

describe('timeline times', () => {
  it('shows a wait of a minute or more, and says what it waited on', () => {
    assert.deepEqual(waitText(t('16:53:36'), t('17:18:47'), undefined, s('16:53:36', 'PR', { icon: 'pr' })), { span: '25 min', label: 'Waiting on the PR', on: 'pr' });
    assert.deepEqual(waitText(t('16:48:03'), t('16:50:02'), s('16:50:02', 'Plan approved', { actor: 'You', icon: 'person' })), { span: '1 min', label: 'Waiting for you', on: 'you' });
    assert.deepEqual(waitText(t('17:20:38'), t('17:21:40')), { span: '1 min', label: 'Nothing running', on: 'idle' });
    assert.equal(waitText(t('17:20:38'), t('17:21:10')), null);
  });

  it('does not count the time a step was running as a wait', () => {
    const run = (at: string, ms: number) => s(at, 'Visual check passed', { durationMs: ms });
    const ci = run('18:55:00', 51_000);
    const visual = run('18:59:00', 204_000);
    // 4 minutes apart, 3m 24s of it the check itself.
    assert.equal(waitText(ci.at, visual.at, visual, ci, [visual, ci]), null);
    // Something ran in between that the list does not show: it is not idle time either.
    const install = run('19:03:00', 230_000);
    assert.equal(waitText(visual.at, t('19:03:10'), undefined, visual, [visual, install]), null);
    assert.deepEqual(waitText(t('18:53:00'), t('18:55:00'), undefined, s('18:53:00', 'Visual check stopped before it finished', { fact: 'stopped' })), { span: '2 min', label: 'Not recorded, the check was cut off', on: 'unknown' });
  });

  it('finds how long the same step took last time', () => {
    assert.equal(lastDuration(api(story), story[story.length - 1]), 50_000);
  });

  it('writes live timers and step times', () => {
    assert.deepEqual([timer(21_400), timer(245_000), timer(3_729_000)], ['0:21', '4:05', '1:02:09']);
    assert.deepEqual([stepDuration(43_000), stepDuration(101_000), stepDuration(120_000)], ['43s', '1m 41s', '2m']);
  });
});
