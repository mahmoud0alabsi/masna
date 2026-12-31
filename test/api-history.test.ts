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
      at: at(0), stage: 'request', kind: 'done', actor: 'Factory', text: 'Request received from the dashboard', links: [], part: 'request', fact: 'dashboard',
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
    assert.equal(one(approved).actor, 'You', 'Masna is for one developer: a person acting from the dashboard is you');
    assert.equal(one(ev(6, 'task.approved', { by: 'sam' })).actor, 'sam', 'a GitHub login stays as it is');
    assert.equal(one(approved).icon, 'person');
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
    assert.deepEqual([failed.stage, failed.kind, failed.text, failed.note], ['review', 'info', 'Attempt 2 failed, trying again', 'timeout']);

    const h = buildHistory(task({ state: 'cancelled' }), [ev(1, 'task.building'), ev(2, 'task.cancelled', { by: 'me@x.com' })], [], null);
    assert.deepEqual([h[0].stage, h[0].text], ['build', 'Cancelled']);
  });

  it('includes agent runs with their runner and log path', () => {
    const [s] = buildHistory(task(), [], [run({ transcriptPath: '/f/t.jsonl' })], null);
    assert.deepEqual(s, { at: at(12), stage: 'build', kind: 'done', actor: 'Claude Code', text: 'Build agent finished in 2m', links: [], logPath: '/f/t.jsonl', durationMs: 120_000, part: 'build' });
    assert.equal(buildHistory(task(), [], [run({ runner: 'codex' })], null)[0].actor, 'Codex');
    assert.equal(buildHistory(task(), [], [run({ runner: 'claude-code' })], null)[0].actor, 'Claude Code');
    const tests = buildHistory(task(), [], [run({ role: 'test', runner: 'docker' })], null)[0];
    assert.deepEqual([tests.stage, tests.actor, tests.text, tests.chip, tests.durationMs], ['build', 'Factory', 'Tests passed', 'Tests', 120_000]);
    assert.equal(buildHistory(task(), [], [run({ role: 'test', runner: 'docker', ok: false })], null)[0].text, 'Tests failed after 2m');
    const install = buildHistory(task(), [], [run({ role: 'install', runner: 'docker' })], null)[0];
    assert.deepEqual([install.actor, install.text, install.quiet], ['Factory', 'Dependencies installed in 2m', true]);
    assert.equal(buildHistory(task(), [], [run({ role: 'review' })], null)[0].actor, 'Reviewer');
    assert.equal(buildHistory(task(), [], [run({ ok: false, exitCode: 1 })], null)[0].text, 'Build agent failed after 2m');
    const live = buildHistory(task({ state: 'done' }), [], [run({ endedAt: null })], null)[0];
    assert.deepEqual([live.kind, live.text, live.at], ['now', 'Build agent running', at(10)]);
  });

  it('says which piece of the run each step is, and what came of it', () => {
    const told = (r: Parameters<typeof run>[0]) => {
      const s = buildHistory(task({ state: 'done' }), [], [run(r)], null)[0];
      return [s.part, s.fact, s.result];
    };
    assert.deepEqual(told({ role: 'test', runner: 'docker', summary: 'Tests  55 passed | 1 skipped' }), ['tests', '55 passed', undefined]);
    assert.deepEqual(told({ role: 'test', runner: 'docker', ok: false }), ['tests', 'failed', 'bad']);
    assert.deepEqual(told({ role: 'test', runner: 'docker', summary: 'No tests ran: no test command' }), ['tests', 'no test command', 'skipped']);
    assert.deepEqual(told({ role: 'ci', runner: 'act', summary: 'Local CI: not run (no Docker).' }), ['local-ci', 'did not run', 'warn']);
    assert.deepEqual(told({ role: 'install', runner: 'docker' }), [undefined, undefined, undefined]);
    const blocked = one(ev(20, 'task.review_blocked', { blocking: 2 }));
    assert.deepEqual([blocked.part, blocked.fact, blocked.result], ['review', '2 blocking', 'bad']);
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
    assert.equal(challenge.length, 1, 'the challenger run and its result are one step');
    assert.deepEqual([challenge[0].actor, challenge[0].text, challenge[0].durationMs], ['Challenger', 'Challenged by Codex: 2 agreed.', 4 * 60_000]);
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

  it('makes an agent run and the event it produced one step, with what the agent said', () => {
    const runs = [
      run({ id: 1, role: 'build', startedAt: at(10), endedAt: at(12), transcriptPath: '/l/b.jsonl', summary: 'The footer shows the version. Tests pass.' }),
      run({ id: 2, role: 'fix', startedAt: at(20), endedAt: at(21), summary: '**Fixed** findings 1 and 3. I could not open a browser.\n\n- more' }),
    ];
    const h = buildHistory(task(), [ev(12, 'task.built', { files: 5 }), ev(21, 'task.fixed', { round: 1 })], runs, null);
    assert.equal(h.length, 2);
    const fixed = h[0];
    assert.deepEqual([fixed.text, fixed.actor, fixed.durationMs, fixed.note, fixed.chip], ['Fix round 1 done', 'Claude Code', 60_000, 'Fixed findings 1 and 3.', 'Fix']);
    const built = h[1];
    assert.deepEqual([built.text, built.actor, built.durationMs, built.logPath, built.note], ['Built, changing 5 files', 'Claude Code', 120_000, '/l/b.jsonl', undefined]);
  });

  it('nests the specialists under the review they followed, each with its name and what it found', () => {
    const rev = (id: number, from: number, to: number | null, summary: string) => run({ id, role: 'review', runner: 'claude-code', startedAt: at(from), endedAt: to === null ? null : at(to), ok: to !== null, summary });
    const runs = [rev(1, 10, 12, 'The export works. One note.'), rev(2, 12, 13, 'Security reviewer: {...'), rev(3, 13, 14, 'Simplicity reviewer: {...'), rev(4, 14, 15, 'Simplicity reviewer: {...')];
    const lenses = ev(15, 'task.lenses', { lenses: ['Security', 'Simplicity'], by: [{ name: 'Security', findings: 0, summary: 'No new risk.' }, { name: 'Simplicity', findings: 2, summary: 'Two helpers do the same.' }] });
    const h = buildHistory(task(), [lenses, ev(15, 'task.pr_reviewed', { head: 'abcdef1', findings: 2, blocking: 0 })], runs, null);
    assert.equal(h.length, 1);
    assert.deepEqual([h[0].runId, h[0].durationMs, h[0].note], [1, 5 * 60_000, 'The export works.']);
    assert.match(h[0].text, /^Reviewed commit abcdef1/);
    assert.deepEqual(h[0].reviewers, [
      { name: 'Security', runId: 2, durationMs: 60_000, findings: 0, note: 'No new risk.' },
      { name: 'Simplicity', runId: 3, durationMs: 120_000, findings: 2, note: 'Two helpers do the same.' },
    ]);
  });

  it('names a specialist while it works, and keeps a later review round apart', () => {
    const rev = (id: number, from: number, to: number | null, summary: string) => run({ id, role: 'review', runner: 'claude-code', startedAt: at(from), endedAt: to === null ? null : at(to), ok: to !== null, summary });
    const h = buildHistory(task({ state: 'reviewing' }), [], [rev(1, 10, 12, 'Fine.'), run({ id: 2, role: 'fix', startedAt: at(13), endedAt: at(14) }), rev(3, 20, 22, 'Fine now.'), rev(4, 22, null, 'Edge cases reviewer: ')], null);
    const reviews = h.filter((s) => !s.current && s.part === 'review');
    assert.deepEqual(reviews.map((s) => [s.text, s.kind, s.reviewers?.map((r) => [r.name, r.running ?? false])]), [
      ['Edge cases reviewer running', 'now', [['Edge cases', true]]],
      ['Reviewed', 'done', undefined],
    ]);
  });

  it('never shows local CI that could not run as passed', () => {
    const notRun = run({ role: 'test', runner: 'act', summary: 'Local CI: not run (it could not run: could not read the workflow files at 1626506: fatal: not a tree object).' });
    const s = buildHistory(task(), [], [notRun], null)[0];
    assert.deepEqual([s.stage, s.kind, s.icon, s.text, s.chip], ['local-ci', 'info', 'warn', 'Local CI did not run', 'Local CI']);
    assert.match(s.note ?? '', /could not read the workflow files/);
    const passed = buildHistory(task(), [], [run({ role: 'test', runner: 'act', summary: 'Local CI (act): `check` passed in 43s.' })], null)[0];
    assert.deepEqual([passed.stage, passed.kind, passed.text], ['local-ci', 'done', 'Local CI passed: check']);
    const tests = buildHistory(task(), [], [run({ role: 'test', runner: 'docker', summary: '\u001b[2m      Tests \u001b[22m 55 passed | 1 skipped (56)' })], null)[0];
    assert.equal(tests.note, '55 passed, 1 skipped');
  });

  it('marks where rounds start, a PR pushed to again, and a plan a new request replaced', () => {
    const h = buildHistory(task({ prNumber: 20 }), [
      ev(1, 'task.planned', { files: 7 }), ev(2, 'task.plan_stale', { reason: 'the Linear description changed after the plan was written' }),
      ev(3, 'task.planned', { files: 7 }), ev(5, 'task.building'), ev(9, 'task.pr_opened', { pr: 20 }),
      ev(30, 'task.conflict', { pr: 20, round: 1, of: 3 }), ev(31, 'task.conflict_resolved', { pr: 20, files: ['a.ts'] }), ev(33, 'task.pr_opened', { pr: 20 }),
      ev(40, 'task.ci_failed', { pr: 20, checks: ['check'], round: 1, of: 3 }), ev(50, 'task.pr_comments', { pr: 20, comments: 1, authors: ['me'] }),
    ], [], null);
    const by = (min: number) => h.find((s) => s.at === at(min))!;
    assert.deepEqual([by(5).starts, by(5).quiet], ['build', true]);
    assert.deepEqual([by(30).starts, by(30).icon, by(30).note], ['conflict', 'conflict', 'Resolving, try 1 of 3']);
    assert.equal(by(31).text, 'Default branch merged in, 1 conflicting file resolved');
    assert.deepEqual([by(9).text, by(33).text], ['Pull request #20 opened', 'PR #20 updated']);
    assert.equal(by(40).starts, 'ci');
    assert.equal(by(50).starts, 'comments');
    assert.equal(by(1).replaced, true);
    assert.equal(by(3).replaced, undefined);
    assert.deepEqual([by(2).icon, by(2).text], ['edit', 'The request changed']);
  });

  it('says a failed attempt and its error on two lines', () => {
    const f = one(ev(15, 'task.step_failed', { state: 'fixing', attempt: 1, error: 'fix agent failed: Not logged in' }));
    assert.deepEqual([f.text, f.note, f.icon], ['Attempt 1 failed, trying again', 'fix agent failed: Not logged in', 'retry']);
  });
});

describe('what the person asked, in the timeline', () => {
  const ME = 'me@example.com';
  it('says who asked for a fix and for which finding', () => {
    const s = one(ev(40, 'task.fix_requested', { by: ME, pr: 31, round: 1, findings: [{ key: 'k', file: 'src/a.ts', message: 'An empty export writes no header row.' }] }), task({ prNumber: 31 }), ME);
    assert.deepEqual([s.text, s.actor, s.icon, s.kind, s.note], ['Asked the agent to fix a finding', 'You', 'person', 'info', 'src/a.ts: An empty export writes no header row.']);
    assert.deepEqual(s.links, [{ label: 'PR #31', href: '/p/web/prs/31' }]);
    assert.equal(one(ev(41, 'task.fix_requested', { by: ME, pr: 31, findings: [{ message: 'a' }, { message: 'b' }] })).text, 'Asked the agent to fix 2 findings');
  });

  it('shows the note a pull request was sent back with, and a hint to a stuck task', () => {
    const back = one(ev(42, 'task.sent_back', { by: ME, pr: 31, note: 'Write the header row even when there are no rows.' }), task({ prNumber: 31 }), ME);
    assert.deepEqual([back.text, back.actor, back.note], ['Sent the pull request back with a note', 'You', 'Write the header row even when there are no rows.']);
    const hint = one(ev(43, 'task.hint', { by: ME, note: 'Read the colour from the theme.', resume: 'fixing' }), task(), ME);
    assert.deepEqual([hint.text, hint.actor, hint.note], ['Gave the agents a hint', 'You', 'Read the colour from the theme.']);
  });

  it('says how many rounds a retry allowed, and keeps a plain retry plain', () => {
    assert.equal(one(ev(44, 'task.retried', { by: ME, resume: 'fixing', fix_grant: 4, more: 2 }), task(), ME).text, 'Allowed 2 more fix rounds');
    assert.equal(one(ev(45, 'task.retried', { by: ME, resume: 'building', fix_grant: 2 }), task(), ME).text, 'Retried');
  });

  it('records a finding set aside and brought back as quiet steps', () => {
    const gone = one(ev(46, 'task.finding_dismissed', { by: ME, finding: { key: 'k', file: 'src/a.ts', message: 'The file name has no date.' } }), task(), ME);
    assert.deepEqual([gone.text, gone.actor, gone.quiet, gone.note], ['Said a finding is not a problem', 'You', true, 'src/a.ts: The file name has no date.']);
    assert.equal(one(ev(47, 'task.finding_restored', { by: ME, finding: { key: 'k', message: 'The file name has no date.' } }), task(), ME).text, 'Brought a finding back');
  });

  it('a round the person asked for reads as theirs while it runs', () => {
    const asked = task({ state: 'fixing', fixRounds: 0, fixGrant: 3, findings: [{ severity: 'minor', message: 'x', askedBy: ME }] });
    assert.equal(buildHistory(asked, [], [], ME)[0].text, 'Fixing what you asked for');
    const note = task({ state: 'fixing', findings: [{ severity: 'blocking', message: 'x', askedBy: ME, note: true }] });
    assert.equal(buildHistory(note, [], [], ME)[0].text, 'Working on your note');
    assert.equal(buildHistory(task({ state: 'fixing', fixRounds: 1, fixGrant: 2, findings: [{ severity: 'blocking', message: 'x' }] }), [], [], ME)[0].text, 'Fixing, round 2 of 2');
  });
});

describe('a paused task', () => {
  const held = { reason: 'cost limit' as const, at: at(9), spent: 3.19, limit: 3 };
  const fixing = () => task({ state: 'fixing', findings: [{ askedBy: 'me@x.com' } as never] });

  it('with no agent running waits for you, and nothing shows as running', () => {
    const h = buildHistory(fixing(), [], [], null, held);
    assert.deepEqual([h[0].kind, h[0].text, h[0].at, h[0].part], ['needs', 'Paused at its cost limit. Resume to carry on.', at(9), 'fix']);
    assert.ok(!h.some((s) => s.kind === 'now'));
    assert.equal(buildHistory(fixing(), [], [], null, { reason: 'paused', at: at(9) })[0].text, 'Paused. Resume to carry on.');
  });

  it('still works while the agent that was running finishes', () => {
    const h = buildHistory(fixing(), [], [run({ role: 'fix', endedAt: undefined })], null, { reason: 'paused', at: at(9) });
    assert.deepEqual([h[0].kind, h[0].text], ['now', 'Fixing what you asked for']);
  });
});
