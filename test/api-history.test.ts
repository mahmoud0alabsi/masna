import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildHistory } from '../src/api/history.ts';
import type { LedgerEvent } from '../src/ledger.ts';
import type { AgentRun, Task } from '../src/tasks/types.ts';

const T0 = Date.parse('2026-12-12T10:00:00Z');
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
let seq = 0;
const ev = (min: number, type: string, payload: Record<string, unknown> = {}, task = 5): LedgerEvent => ({
  seq: ++seq, ts: at(min), project: 'web', type, payload: { task, ...payload }, hash: 'h',
});
const task = (o: Partial<Task> = {}): Task =>
  ({
    id: 5, project: 'web', source: 'dashboard', linearId: null, linearKey: null, linearUrl: null, title: 'T', body: 'b', bodyHash: 'x',
    state: 'done', resumeState: null, stuckReason: null, plan: null, planHash: null, planFiles: [], planBodyHash: null, approvedBy: null,
    approvedVia: null, reviseNotes: null, fixRounds: 0, fixGrant: 2, findings: [], branch: null, prNumber: null, prUrl: null, attempts: 0,
    createdAt: at(0), updatedAt: at(60), ...o,
  }) as Task;
const run = (o: Partial<AgentRun>): AgentRun =>
  ({ id: 1, taskId: 5, role: 'build', runner: 'claude', startedAt: at(10), endedAt: at(12), exitCode: 0, ok: true, summary: '', usage: null, transcriptPath: null, ...o }) as AgentRun;
const one = (e: LedgerEvent, t = task(), viewer: string | null = null) => buildHistory(t, [e], [], viewer)[0];

describe('task history', () => {
  it('names each step, its stage and who did it', () => {
    assert.deepEqual(one(ev(0, 'task.created', { source: 'dashboard' })), {
      at: at(0), stage: 'request', kind: 'done', actor: 'Factory', text: 'Request received from the dashboard', links: [],
    });
    const lin = one(ev(0, 'task.created', { source: 'linear' }), task({ source: 'linear', linearKey: 'PER-4', linearUrl: 'https://linear.app/x/PER-4' }));
    assert.equal(lin.actor, 'Linear');
    assert.equal(lin.text, 'Request received from PER-4');
    assert.deepEqual(lin.links, [{ label: 'PER-4', href: 'https://linear.app/x/PER-4' }]);
    assert.deepEqual(one(ev(0, 'task.created'), task({ source: 'linear', linearKey: 'PER-4', linearUrl: 'javascript:alert(1)' })).links, []);

    const planned = one(ev(5, 'task.planned', { files: 3 }));
    assert.equal(planned.stage, 'plan');
    assert.equal(planned.kind, 'done');
    assert.equal(planned.text, 'Plan written, touching 3 files');
    assert.deepEqual(planned.links, [{ label: 'Show plan', href: '#plan' }]);

    const approved = ev(6, 'task.approved', { by: 'me@x.com' });
    assert.equal(one(approved, task(), 'me@x.com').actor, 'You');
    assert.equal(one(approved).actor, 'me@x.com');
    assert.equal(one(approved).stage, 'approve');
    assert.equal(one(approved).text, 'Plan approved');

    const blocked = one(ev(20, 'task.review_blocked', { blocking: 2 }));
    assert.deepEqual([blocked.stage, blocked.kind, blocked.actor, blocked.text], ['review', 'info', 'Reviewer', 'Reviewer found 2 blocking issues']);
    assert.deepEqual(blocked.links, [{ label: 'See findings', href: '#findings' }]);

    assert.deepEqual([one(ev(25, 'task.fixed', { round: 1 })).stage, one(ev(25, 'task.fixed', { round: 1 })).text], ['review', 'Fix round 1 done']);

    const pr = one(ev(30, 'task.pr_opened', { pr: 12 }));
    assert.deepEqual([pr.stage, pr.text], ['pr', 'Pull request #12 opened']);
    assert.deepEqual(pr.links, [{ label: 'PR #12', href: '/p/web/prs/12' }]);

    const merged = one(ev(40, 'task.done', { by: 'github', pr: 12 }));
    assert.deepEqual([merged.stage, merged.actor, merged.text], ['merge', 'GitHub', 'Merged']);
    assert.equal(one(ev(40, 'task.done', { by: 'me@x.com' })).text, 'Marked done');

    const stuck = one(ev(15, 'task.stuck', { from: 'building', reason: 'tests failed' }));
    assert.deepEqual([stuck.stage, stuck.kind, stuck.text], ['build', 'stuck', 'Stuck: tests failed']);

    const failed = one(ev(15, 'task.step_failed', { state: 'reviewing', attempt: 2, error: 'timeout' }));
    assert.deepEqual([failed.stage, failed.kind, failed.text], ['review', 'info', 'Attempt 2 failed: timeout. Trying again.']);

    const h = buildHistory(task({ state: 'cancelled' }), [ev(1, 'task.building'), ev(2, 'task.cancelled', { by: 'me@x.com' })], [], null);
    assert.deepEqual([h[0].stage, h[0].text], ['build', 'Cancelled']);
  });

  it('includes agent runs with their runner and log path', () => {
    const [s] = buildHistory(task(), [], [run({ transcriptPath: '/f/t.jsonl' })], null);
    assert.deepEqual(s, { at: at(12), stage: 'build', kind: 'done', actor: 'Claude Code', text: 'Build agent finished in 2m', links: [], logPath: '/f/t.jsonl' });
    assert.equal(buildHistory(task(), [], [run({ runner: 'codex' })], null)[0].actor, 'Codex');
    assert.equal(buildHistory(task(), [], [run({ runner: 'claude-code' })], null)[0].actor, 'Claude Code');
    const tests = buildHistory(task(), [], [run({ role: 'test', runner: 'docker' })], null)[0];
    assert.deepEqual([tests.stage, tests.actor, tests.text], ['build', 'Factory', 'Tests passed in 2m']);
    assert.equal(buildHistory(task(), [], [run({ role: 'test', runner: 'docker', ok: false })], null)[0].text, 'Tests failed after 2m');
    const install = buildHistory(task(), [], [run({ role: 'install', runner: 'docker' })], null)[0];
    assert.deepEqual([install.actor, install.text], ['Factory', 'Dependencies installed in 2m']);
    assert.equal(buildHistory(task(), [], [run({ role: 'review' })], null)[0].actor, 'Reviewer');
    assert.equal(buildHistory(task(), [], [run({ ok: false, exitCode: 1 })], null)[0].text, 'Build agent failed after 2m');
    const live = buildHistory(task({ state: 'done' }), [], [run({ endedAt: null })], null)[0];
    assert.deepEqual([live.kind, live.text, live.at], ['now', 'Build agent running', at(10)]);
  });

  it('is newest first and ignores other tasks’ events', () => {
    const h = buildHistory(task(), [ev(0, 'task.created'), ev(5, 'task.planned', { files: 1 }), ev(7, 'task.planned', { files: 9 }, 6)], [], null);
    assert.deepEqual(h.map((s) => s.stage), ['plan', 'request']);
    assert.equal(h[0].text, 'Plan written, touching 1 file');
  });

  it('adds a now or needs step on top for the current state', () => {
    const review = buildHistory(task({ state: 'plan_review', updatedAt: at(9) }), [ev(0, 'task.created')], [], null)[0];
    assert.deepEqual([review.stage, review.kind, review.text], ['approve', 'needs', 'Waiting for a person to approve the plan']);
    const building = buildHistory(task({ state: 'building' }), [], [], null)[0];
    assert.deepEqual([building.stage, building.kind, building.text], ['build', 'now', 'Building']);
    assert.equal(buildHistory(task({ state: 'cancelled' }), [], [], null).length, 0);
  });

  it('puts the challenger on its own Challenge stage (Careful)', () => {
    const runs = [run({ id: 1, role: 'review', startedAt: at(20), endedAt: at(24) }), run({ id: 2, role: 'challenge', runner: 'codex', startedAt: at(24), endedAt: at(28) })];
    const h = buildHistory(task(), [ev(28, 'task.debated', { challenger: 'codex', agreed: 2, downgraded: 0, contested: 0, withdrawn: 0, added: 0 })], runs, null);
    const challenge = h.filter((s) => s.stage === 'challenge');
    assert.equal(challenge.length, 2, 'the challenger run and its result');
    assert.ok(challenge.every((s) => s.actor === 'Challenger'));
    assert.ok(challenge.some((s) => s.text === 'Challenged by Codex: 2 agreed.'), 'the result says what the challenger did');
    assert.equal(h.find((s) => s.actor === 'Reviewer')!.stage, 'review');
    const live = buildHistory(task({ state: 'reviewing' }), [], [run({ id: 3, role: 'challenge', startedAt: at(24), endedAt: null })], null)[0];
    assert.deepEqual([live.stage, live.kind, live.text], ['challenge', 'now', 'Challenging the review']);
    const reviewing = buildHistory(task({ state: 'reviewing' }), [], [run({ id: 1, role: 'review', startedAt: at(20), endedAt: null })], null)[0];
    assert.deepEqual([reviewing.stage, reviewing.text], ['review', 'Reviewing']);
  });

  it('files PR comment rounds under Fix PR comments, and the work before them where it was', () => {
    const events = [ev(10, 'task.fixed', { round: 1 }), ev(30, 'task.pr_opened', { pr: 12 }), ev(40, 'task.pr_comments', { pr: 12, comments: 2, authors: ['sam'] }), ev(50, 'task.fixed', { round: 2 })];
    const runs = [run({ id: 1, role: 'fix', startedAt: at(5), endedAt: at(9) }), run({ id: 2, role: 'fix', startedAt: at(41), endedAt: at(49) }), run({ id: 3, role: 'review', startedAt: at(50), endedAt: at(55) })];
    const h = buildHistory(task({ state: 'reviewing', prNumber: 12, updatedAt: at(56) }), events, runs, null);
    const stageAt = (min: number) => h.filter((s) => s.at === at(min)).map((s) => s.stage);
    assert.deepEqual(stageAt(10), ['review']);
    assert.deepEqual(stageAt(9), ['review']);
    assert.deepEqual(stageAt(30), ['pr']);
    assert.deepEqual(stageAt(40), ['pr-fixes']);
    assert.deepEqual(stageAt(49), ['pr-fixes']);
    assert.deepEqual(stageAt(50), ['pr-fixes']);
    assert.deepEqual(stageAt(55), ['pr-fixes']);
    assert.deepEqual([h[0].stage, h[0].kind], ['pr-fixes', 'now']);
  });

  it('puts local CI on its own step, and CI fixes on GitHub on theirs', () => {
    const ci = buildHistory(task({ state: 'reviewing' }), [], [run({ role: 'ci', runner: 'act', startedAt: at(10), endedAt: at(11), ok: false })], null)[1];
    assert.deepEqual([ci.stage, ci.actor, ci.text], ['local-ci', 'Factory', 'Local CI failed after 1m']);
    const running = buildHistory(task({ state: 'reviewing' }), [], [run({ role: 'ci', runner: 'act', endedAt: null })], null)[0];
    assert.deepEqual([running.stage, running.kind, running.text], ['local-ci', 'now', 'Running your CI locally']);
    assert.equal(one(ev(10, 'task.local_ci', { jobs: [] })), undefined, 'a run that happened is shown by the run itself');
    assert.equal(one(ev(10, 'task.local_ci', { note: 'Docker is not running' })).text, 'Local CI did not run: Docker is not running');
    const failed = one(ev(20, 'task.ci_failed', { pr: 12, checks: ['check'], round: 1, of: 3 }), task({ prNumber: 12 }));
    assert.deepEqual([failed.stage, failed.text], ['ci-fixes', 'CI failed on GitHub (check): fix round 1 of 3']);
    assert.equal(one(ev(25, 'task.ci_fixed', { pr: 12, round: 1, head: 'abcdef1234' })).text, 'CI fix round 1 pushed, commit abcdef1');
    const fixing = buildHistory(task({ state: 'fixing', prNumber: 12, findings: [{ severity: 'blocking', priority: 5, message: 'x', ci: 'check' }] }), [], [], null)[0];
    assert.deepEqual([fixing.stage, fixing.text], ['ci-fixes', 'Fixing the failing CI']);
  });
});
