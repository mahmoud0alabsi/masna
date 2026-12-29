import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeOffer } from '../lib/approve.ts';
import { findingLink, findingList } from '../lib/findings.ts';
import { agentTimeText, barLine, nextWaiting, noteOffer, failingTests, headMeta, policyWords, retryLabel, stateChip, stillFailing, stuckHelp, taskCrumb, reviewWhy, taskWhy } from '../lib/taskHead.ts';

const task = (o: object = {}) => ({ state: 'building', prNumber: null, stuckReason: null, resumeState: null, fixRounds: 0, fixGrant: 3, ...o });
const detail = (t: object = {}, o: object = {}) => ({ task: task(t), pr: null, runs: [], need: null, canApproveHere: true, approveNote: '', ...o }) as never;
const open = (waiting: string, o: object = {}) => detail({ state: 'pr_open', prNumber: 31 }, { pr: { state: 'open', waiting, checks: [], checksLive: false }, ...o });
const decision = { verdict: 'needs_human', finalTier: 'high', deterministicTier: 'medium', tripwires: [], policySource: 'repo:main:.masna/policy.yml' };
const pr = (o: object = {}) => ({ history: [decision], reasons: [{ id: 'size', detail: '2218' }], outcome: null, ci: 'passing', approvedBy: null, files: [{ path: 'a.ts' }, { path: 'b.ts' }], failing: null, refused: null, mergesAlone: false, branch: { name: 'masna/x', fromFork: false, willDelete: false }, ...o }) as never;
const text = (w: ReturnType<typeof taskWhy> | ReturnType<typeof reviewWhy>) => w!.lead.map((s) => s.text).join('');

describe('the chip beside the title', () => {
  it('is coloured by who acts', () => {
    assert.deepEqual(stateChip(detail({ state: 'plan_review' })), { label: 'Approve the plan', tone: 'you' });
    assert.deepEqual(stateChip(detail({ state: 'test_review' })), { label: 'Check the tests', tone: 'you' });
    assert.deepEqual(stateChip(detail({ state: 'stuck' })), { label: 'Stuck', tone: 'bad' });
    assert.deepEqual(stateChip(detail({ state: 'building' })), { label: 'Building', tone: 'agent' });
    assert.deepEqual(stateChip(detail({ state: 'approved' })), { label: 'Approved', tone: 'masna' });
    assert.deepEqual(stateChip(detail({ state: 'cancelled' })), { label: 'Cancelled', tone: 'neutral' });
    assert.deepEqual(stateChip(detail({ state: 'done', prNumber: 3 }, { pr: { mergedBy: 'factory' } })), { label: 'Merged by Masna', tone: 'ok' });
    assert.deepEqual(stateChip(open('needs_you')), { label: 'Review and merge', tone: 'you' });
    assert.deepEqual(stateChip(open('auto_merging')), { label: 'Merging on its own', tone: 'masna' });
    assert.deepEqual(stateChip(open('needs_you', { runs: [{ endedAt: null }] })), { label: 'PR open', tone: 'masna' }, 'an agent is still at work on it');
  });
});

describe('what the Review tab opens with, in every state', () => {
  const merged = (by: string | undefined, o: object = {}) => detail({ state: 'done', prNumber: 28 }, { pr: { state: 'merged', mergedBy: by, gate: { tier: 'medium', verdict: 'would_auto_merge' }, checks: [], checksLive: false, waiting: null }, ...o });
  const rule = { reasons: [{ id: 'auto', detail: 'medium' }, { id: 'start', detail: 'ui-components' }], outcome: { state: 'merged' } };

  it('is the same box as "why it needs you" when something is asked', () => {
    assert.deepEqual(reviewWhy(open('needs_you'), pr()), taskWhy(open('needs_you'), pr()));
    assert.deepEqual(reviewWhy(detail({ state: 'stuck', stuckReason: 'x' })), taskWhy(detail({ state: 'stuck', stuckReason: 'x' })));
  });

  it('says who merged it and what the gate had decided, in the past tense', () => {
    const you = reviewWhy(merged('person'), pr({ ...rule, history: [{ ...decision, verdict: 'would_auto_merge', finalTier: 'medium' }], approvedBy: '44+sam@users.noreply.github.com' }));
    assert.deepEqual([you.tone, you.heading], ['ok', 'Merged by you']);
    assert.equal(text(you), 'This PR changed 2 files. The rule “ui-components” rated these files medium risk, which did not need a person by your rules. It was merged after sam approved it.');
    assert.deepEqual([you.fine, you.code, you.rule], ['Decided by {file} on main.', '.masna/policy.yml', true]);

    const needed = reviewWhy(merged('person'), pr({ outcome: { state: 'merged' }, approvedBy: 'sam@x.com' }));
    assert.equal(text(needed), 'This PR changed 2 files. At 2218 lines it was over the small-change limit, so it was high risk, so it needed a person. It was merged after sam approved it.');
    assert.match(text(reviewWhy(merged('person'), pr({ outcome: { state: 'merged' } }))), /so it needed a person\. A person merged it on GitHub\.$/);

    const rules = reviewWhy(merged('factory'), pr({ ...rule, history: [{ ...decision, verdict: 'would_auto_merge', finalTier: 'low' }], reasons: [{ id: 'start', detail: 'docs' }], files: [{ path: 'docs/guide.md' }] }));
    assert.deepEqual([rules.tone, rules.heading], ['masna', 'Merged by your rules']);
    assert.equal(text(rules), 'This PR changed docs/guide.md. The rule “docs” rated that file low risk, so your rules let Masna merge it on its own once the checks passed.');
  });

  it('still says it before the pull request is read, and for a task marked done', () => {
    assert.equal(text(reviewWhy(merged('person'))), 'The gate rated this pull request medium risk. A person merged it.');
    assert.equal(text(reviewWhy(merged('factory'))), 'The gate rated this pull request medium risk. Masna merged it on its own.');
    const done = reviewWhy(detail({ state: 'done' }));
    assert.deepEqual([done.heading, text(done)], ['Done', 'This task is marked done. It has no pull request.']);
  });

  it('says who an open pull request waits on when it is not the person', () => {
    const auto = reviewWhy(open('auto_merging'), pr({ history: [{ ...decision, verdict: 'would_auto_merge', finalTier: 'low' }], mergesAlone: true }));
    assert.deepEqual([auto.tone, auto.heading], ['masna', 'Merging on its own']);
    assert.match(text(auto), /so Masna merges it on its own once CI is green/);
    assert.equal(text(reviewWhy(open('approved'))), 'You approved it. Masna merges it once GitHub allows.');
    assert.equal(reviewWhy(open('pending')).heading, 'Waiting for checks');
  });

  it('says so when agents are at work, when nothing is asked yet, and when it is over', () => {
    const fixing = reviewWhy(open('needs_you', { runs: [{ endedAt: null }] }));
    assert.deepEqual([fixing.tone, fixing.heading, text(fixing)], ['agent', 'Agents are working on it', 'An agent is at work on this pull request. Nothing is asked of you until it finishes.']);
    assert.match(text(reviewWhy(detail({ state: 'building' }, { runs: [{ endedAt: null }] }))), /at work on this task/);
    assert.equal(reviewWhy(detail({ state: 'reviewing' })).heading, 'Nothing is asked of you yet');
    assert.deepEqual([reviewWhy(detail({ state: 'cancelled' })).tone, reviewWhy(detail({ state: 'cancelled' })).heading], ['neutral', 'This task was cancelled']);
    assert.equal(reviewWhy(detail({ state: 'pr_open', prNumber: 3 }, { pr: { state: 'closed', checks: [], checksLive: false } })).heading, 'The pull request was closed');
  });
});

describe('why it needs you', () => {
  it('says nothing when nothing is asked', () => {
    for (const state of ['new', 'planning', 'building', 'reviewing', 'fixing', 'done', 'cancelled']) assert.equal(taskWhy(detail({ state })), null, state);
    assert.equal(taskWhy(open('auto_merging')), null);
    assert.equal(taskWhy(open('approved')), null);
    assert.equal(taskWhy(open('needs_you', { runs: [{ endedAt: null }] })), null);
  });

  it('gives the gate’s own sentence and the policy for a PR that waits for review', () => {
    const w = taskWhy(open('needs_you'), pr())!;
    assert.equal(w.tone, 'you');
    assert.equal(text(w), 'This PR changes 2 files. At 2218 lines it is over the small-change limit, so it is high risk, so Masna won’t merge it without you. CI is passing.');
    assert.deepEqual([w.fine, w.code], ['Decided by {file} on main.', '.masna/policy.yml']);
    assert.equal(text(taskWhy(open('needs_you'))), 'Review it, then merge.', 'before the PR is read');
  });

  it('says what failed when CI fails or the task is stuck', () => {
    const ci = taskWhy(open('ci_failing'), pr({ ci: 'failing', failing: [{ name: 'check', step: 'Run npm test', error: 'boom\nmore' }] }))!;
    assert.deepEqual([ci.tone, text(ci), ci.fine], ['bad', 'It cannot merge until CI passes. “npm test” in check failed.', 'boom']);
    const stuck = taskWhy(detail({ state: 'stuck', stuckReason: 'review still blocking after 3 fix rounds', fixRounds: 3 }))!;
    assert.deepEqual([stuck.tone, stuck.heading, text(stuck), stuck.fine], ['bad', 'This task is stuck', 'Review still blocking after 3 fix rounds.', undefined], 'the rounds used are on the line under the title');
    assert.equal(text(taskWhy(detail({ state: 'stuck' }))), 'No reason was recorded.');
  });

  it('says who may approve a plan, and why the tests wait', () => {
    assert.match(taskWhy(detail({ state: 'plan_review' }))!.fine!, /^Anyone may approve/);
    const blocked = taskWhy(detail({ state: 'plan_review' }, { need: ['ana'], canApproveHere: false, approveNote: 'Sign in as ana.' }))!;
    assert.equal(blocked.fine, 'Needs approval from: ana. Sign in as ana.');
    assert.equal(taskWhy(detail({ state: 'plan_review' }, { need: { error: 'bad yaml' } }))!.tone, 'bad');
    assert.match(text(taskWhy(detail({ state: 'test_review' }, { tests: { waiting: { why: 'not_red' } } }))), /already pass on the old code/);
    assert.match(text(taskWhy(detail({ state: 'test_review' }))), /written before any code changed/);
  });

  it('reads a policy source as a file and a branch', () => {
    assert.deepEqual(policyWords('repo:main:.masna/policy.yml'), { file: '.masna/policy.yml', branch: 'main' });
    assert.deepEqual(policyWords('built-in'), { file: 'built-in', branch: null });
    assert.equal(policyWords(''), null);
  });
});

describe('the action bar', () => {
  it('is there only when the task waits for you or is stuck', () => {
    for (const state of ['new', 'planning', 'building', 'reviewing', 'fixing', 'done', 'cancelled']) assert.equal(barLine(detail({ state })), null, state);
    assert.equal(barLine(open('auto_merging'), pr()), null);
    assert.equal(barLine(open('pending'), pr()), null);
    assert.equal(barLine(detail({ state: 'plan_review' }))!.tone, 'you');
    assert.equal(barLine(detail({ state: 'test_review' }))!.tone, 'you');
  });

  it('offers a note while an agent writes, when the engine takes one', () => {
    const writing = Object.assign(detail({ state: 'building' }) as object, { asks: { note: null } }) as never;
    assert.equal(barLine(writing)!.short, 'Agents at work');
    assert.deepEqual(noteOffer(writing, true), { kind: 'note', label: 'Send a note', short: 'Note', blocked: null });
    assert.match(noteOffer(writing, false)!.blocked!, /approves plans/);
  });

  it('says how the checks went, in a sentence and in a few words', () => {
    assert.deepEqual(barLine(open('needs_you'), pr()), { tone: 'ok', text: 'Checks passed.', short: 'Checks passed' });
    // What happens to the branch is the pull request panel's to say, so the line stays one sentence.
    assert.deepEqual(barLine(open('needs_you'), pr({ ci: null, branch: { name: 'x', fromFork: false, willDelete: true } })), { tone: 'you', text: 'No checks reported yet.', short: 'No checks yet' });
    assert.deepEqual(barLine(open('needs_you'), pr({ ci: 'running' })), { tone: 'you', text: 'Checks are still running.', short: 'Checks running' });
    assert.deepEqual(barLine(open('needs_you'), pr({ ci: 'failing' })), { tone: 'bad', text: 'CI is failing.', short: 'CI is failing' });
    assert.equal(barLine(open('needs_you'))!.short, 'Waits for your review', 'before the pull request is read');
    assert.equal(barLine(open('ci_failing'), pr())!.tone, 'bad');
  });

  it('says why GitHub refused the merge, and offers to check again', () => {
    const line = barLine(open('needs_you'), pr({ approvedBy: 'me@x.dev', refused: { message: 'Base branch was modified', retrying: false } }))!;
    assert.deepEqual(line, { tone: 'bad', text: 'Not merged. GitHub refused: Base branch was modified. Fix the cause, then press “Check again”.', short: 'Not merged', recheck: true });
  });

  it('shows the merge as it happens', () => {
    const line = barLine(open('approved'), pr({ approvedBy: 'me@x.dev', refused: null }))!;
    assert.deepEqual(line.steps, [{ label: 'Approved', state: 'done' }, { label: 'Merging PR #31', state: 'now' }, { label: 'Done', state: 'next' }]);
    assert.equal(line.short, 'Merging…');
    assert.deepEqual(barLine(open('approved'))!.steps, line.steps, 'before the pull request is read');
    const again = barLine(open('needs_you'), pr({ approvedBy: 'me@x.dev', refused: { message: 'Busy', retrying: true } }))!;
    assert.equal(again.steps![1].label, 'Retrying the merge');
  });

  it('shows what comes after an approved plan', () => {
    assert.deepEqual(barLine(detail({ state: 'approved' }))!.steps, [{ label: 'Plan approved', state: 'done' }, { label: 'Preparing the workspace', state: 'now' }, { label: 'Building', state: 'next' }]);
  });

  it('points to the next thing that waits for you once a merge is done', () => {
    const items = [
      { kind: 'task', signal: 'running', task: 8, num: 8, updatedAt: '2026-01-03' },
      { kind: 'task', signal: 'needs_person', task: 6, num: 6, updatedAt: '2026-01-04' },
      { kind: 'task', signal: 'needs_person', task: 4, num: 4, updatedAt: '2026-01-01' },
      { kind: 'task', signal: 'needs_person', task: 5, num: 5, updatedAt: '2026-01-02' },
    ] as never;
    assert.deepEqual(nextWaiting(items, 6, 'web'), { label: 'Next: review #5', href: '/p/web/tasks/5' });
    assert.equal(nextWaiting([], 6, 'web'), null);
  });

  it('says what a retry does for a stuck task', () => {
    assert.equal(barLine(detail({ state: 'stuck', resumeState: 'building' }))!.text, 'Nothing was pushed to GitHub. Retry picks it up where it stopped.');
    assert.equal(barLine(detail({ state: 'stuck', resumeState: 'building', prNumber: 4 }))!.text, 'Retry picks it up where it stopped.', 'a task with a pull request did push');
    assert.equal(barLine(detail({ state: 'stuck', resumeState: 'fixing', fixRounds: 3 }))!.text, 'Nothing was pushed to GitHub. The fix rounds are used up.');
    assert.equal(barLine(detail({ state: 'stuck', resumeState: 'fixing', fixRounds: 3 }))!.short, 'Fix rounds used up');
    assert.equal(barLine(detail({ state: 'stuck', resumeState: 'building' }))!.short, 'Stuck, retry resumes it');
    assert.equal(retryLabel(task({ state: 'stuck', resumeState: 'fixing', fixRounds: 3 }) as never), 'Allow more fix rounds');
    assert.equal(retryLabel(task({ state: 'stuck', resumeState: 'fixing', fixRounds: 1 }) as never), 'Retry');
    assert.equal(retryLabel(task({ state: 'stuck', resumeState: 'building' }) as never), 'Retry');
  });

  it('offers to merge here when allowed, else a review on GitHub', () => {
    const p = { open: true, verdict: 'needs_human', ci: 'passing' as const, mayMerge: true, mergeBlocked: null, approvedBy: null, needsPerson: true, onGitHub: true };
    assert.deepEqual(mergeOffer(p), { kind: 'here', blocked: null, hint: null });
    assert.deepEqual(mergeOffer({ ...p, ci: 'failing' }), { kind: 'here', blocked: 'CI is failing.', hint: 'Turns on once CI passes' });
    assert.equal(mergeOffer({ ...p, ci: null })!.hint, 'Waiting for CI to pass.');
    assert.deepEqual(mergeOffer({ ...p, ci: null, ciUnlisted: true }), { kind: 'here', blocked: null, hint: 'No CI is listed for this project, so only your review and Masna’s own test run stand behind this merge' });
    assert.deepEqual(mergeOffer({ ...p, mergeBlocked: 'The project is in observe mode.' }), { kind: 'github', blocked: null, hint: 'Merging from here is off: the project is in observe mode' });
    assert.equal(mergeOffer({ ...p, mayMerge: false })!.kind, 'github');
    assert.equal(mergeOffer({ ...p, approvedBy: 'me' }), null);
    assert.equal(mergeOffer({ ...p, open: false }), null);
    assert.equal(mergeOffer({ ...p, mayMerge: false, verdict: 'pending', needsPerson: false }), null);
  });
});

describe('what the reviewers found', () => {
  const f = (o: object) => ({ severity: 'minor', message: 'From and To default to the same account. Move To off From.', ...o }) as never;

  it('splits what is worth a look from what was minor and settled, blocking first', () => {
    const l = findingList([f({ debate: 'downgraded', challenge: 'Only hand-edited data.' }), f({ debate: 'agreed', priority: 2 }), f({ severity: 'blocking', debate: 'downgraded', message: 'Loses data' })]);
    assert.deepEqual(l.look.map((x) => x.severity), ['Blocking', 'Minor']);
    assert.equal(l.settled.length, 1);
    assert.equal(l.count, '2 worth a look, 1 minor and settled');
    assert.equal(findingList([]).count, 'Nothing found');
    assert.equal(findingList([f({ debate: 'downgraded' })]).count, '1 minor and settled');
  });

  it('gives one sentence, who raised it and who agreed', () => {
    const [a] = findingList([f({ debate: 'agreed', foundBy: 'General', file: 'src/T.tsx', lines: [14, 38] })]).look;
    assert.deepEqual([a.title, a.rest, a.who, a.where], ['From and To default to the same account.', 'Move To off From.', 'Reviewer and challenger agree.', 'src/T.tsx:14-38']);
    const who = (o: object) => findingList([f(o)]).look.concat(findingList([f(o)]).settled)[0].who;
    assert.equal(who({ foundBy: 'Tests', debate: 'agreed' }), 'Tests reviewer. Challenger agrees.');
    assert.equal(who({ debate: 'contested' }), 'Reviewer. The challenger disagrees.');
    assert.equal(who({ debate: 'downgraded' }), 'Reviewer. The challenger rated it lower.');
    assert.equal(who({ debate: 'added' }), 'Raised by the challenger.');
    assert.equal(who({ author: 'ana' }), '@ana on the pull request.');
    assert.equal(who({ ci: 'build' }), 'CI check build.');
    assert.equal(who({}), 'Reviewer.');
  });

  it('links a finding to its lines at the reviewed commit, only with a real repo and commit', () => {
    assert.equal(findingLink('me/app', 'abc1234', { file: 'src/a b.ts', lines: [3, 9] }), 'https://github.com/me/app/blob/abc1234/src/a%20b.ts#L3-L9');
    assert.equal(findingLink('me/app', 'abc1234', { file: 'a.ts', lines: [3, 3] }), 'https://github.com/me/app/blob/abc1234/a.ts#L3');
    assert.equal(findingLink('me/app', 'abc1234', { file: 'a.ts' }), 'https://github.com/me/app/blob/abc1234/a.ts');
    assert.equal(findingLink('me/app', null, { file: 'a.ts' }), null);
    assert.equal(findingLink('javascript:alert(1)', 'abc1234', { file: 'a.ts' }), null);
    assert.equal(findingLink('me/app', 'abc1234', {}), null);
  });
});

describe('the head of the task page', () => {
  const files = [{ additions: 2000, deletions: 100 }, { additions: 77, deletions: 41 }];
  const now = Date.parse('2026-12-25T16:10:00Z');
  const meta = (d: unknown, x: object = {}) => headMeta({ history: [], ...(d as object) } as never, { now, files: [], agentMs: 0, ...x });
  const words = (items: ReturnType<typeof headMeta>) => items.map((m) => (m.kind === 'lines' ? `${m.files} files +${m.added} −${m.removed}` : m.kind === 'text' ? m.text : `${m.kind}:${m.label}`));

  it('a task that waits for your review leads with its risk and size, then what it took', () => {
    const d = { ...(open('needs_you') as object), costUsd: 2.731 };
    assert.deepEqual(words(meta(d, { risk: 'high', files, agentMs: 32 * 60_000 })), ['chip:High risk', '2 files +2077 −141', '32 min of agent time', '$2.73']);
    const first = meta(d, { risk: 'high' })[0];
    assert.equal(first.kind === 'chip' && first.tone, 'bad');
  });

  it('a stuck task leads with Stuck and the fix rounds it used', () => {
    const d = { ...(detail({ state: 'stuck', fixRounds: 3, createdAt: '2026-12-25T15:00:00Z' }) as object), costUsd: 1.92 };
    assert.deepEqual(words(meta(d, { agentMs: 41 * 60_000 })), ['chip:Stuck', '3 fix rounds used', '41 min of agent time', '$1.92']);
  });

  it('a task agents work on says so in their colour, how long it has been, and the cost so far', () => {
    const d = { ...(detail({ state: 'building', createdAt: '2026-12-25T16:04:00Z' }) as object), costUsd: 0.48 };
    const items = meta(d, { agentMs: 200_000 });
    assert.deepEqual(words(items), ['word:Building', '6 min in', '$0.48 so far']);
    assert.equal(items[0].kind === 'word' && items[0].tone, 'agent');
  });

  it('a plan that waits says how long it took to write and how many files it touches', () => {
    const d = { ...(detail({ state: 'plan_review', planFiles: ['a', 'b'], createdAt: '2026-12-25T16:00:00Z' }) as object), costUsd: 0.31, history: [{ part: 'plan', durationMs: 58_000 }] };
    assert.deepEqual(words(meta(d, { agentMs: 58_000 })), ['Plan written in 58s', '2 files', '58s of agent time', '$0.31 so far']);
  });

  it('a finished task says how it ended, and leaves out a cost nobody reported', () => {
    const d = detail({ state: 'done', prNumber: 3 }, { pr: { mergedBy: 'person' } });
    const items = meta(d, { agentMs: 19 * 60_000 });
    assert.equal(items[0].kind, 'word');
    assert.deepEqual(words(items).slice(1), ['19 min of agent time']);
  });

  it('says agent time in the largest unit that fits', () => {
    assert.equal(agentTimeText(0), null);
    assert.equal(agentTimeText(42_000), '42s of agent time');
    assert.equal(agentTimeText(19.6 * 60_000), '20 min of agent time');
    assert.equal(agentTimeText(65 * 60_000), '1 h 5 min of agent time');
    assert.equal(agentTimeText(120 * 60_000), '2 h of agent time');
  });

  it('the trail names the project, the task, its pull request and its card outside', () => {
    const t = { id: 17, num: 17, project: 'nest-egg', prNumber: 31 };
    assert.deepEqual(taskCrumb(t, { project: '/p/nest-egg', pr: 'https://github.com/a/b/pull/31', card: { label: 'Linear PER-16', href: 'https://linear.app/x' } }), [
      { label: 'nest-egg', href: '/p/nest-egg' },
      { label: 'Task #17' },
      { label: 'PR #31', href: 'https://github.com/a/b/pull/31', external: true },
      { label: 'Linear PER-16', aside: true, href: 'https://linear.app/x', external: true },
    ]);
    assert.deepEqual(taskCrumb({ ...t, prNumber: null }, { project: '/p/nest-egg' }).map((c) => c.label), ['nest-egg', 'Task #17']);
    assert.equal(taskCrumb(t, { project: '/p/nest-egg', pr: null })[2].href, undefined, 'a pull request with no known address is plain text');
  });
});

describe('a stuck task', () => {
  it('lists the tests its output names as failing, each once', () => {
    const vitest = ' FAIL  src/components/SpendingChart.test.tsx > SpendingChart > uses the theme bar colour\n × legend text passes contrast in dark mode 12ms\n × legend text passes contrast in dark mode 12ms\n Tests  2 failed | 177 passed';
    assert.deepEqual(failingTests(vitest), [{ file: 'SpendingChart.test.tsx', name: 'uses the theme bar colour' }, { name: 'legend text passes contrast in dark mode' }]);
    assert.deepEqual(failingTests('not ok 3 - adds two numbers\nok 4 - other\n✖ rounds half up (1.2ms)'), [{ name: 'adds two numbers' }, { name: 'rounds half up' }]);
    assert.deepEqual(failingTests('Tests  179 passed | 1 skipped'), []);
    assert.equal(failingTests(Array.from({ length: 20 }, (_, i) => `× test ${i}`).join('\n')).length, 8);
  });

  it('reads them from the latest test run only when that run failed', () => {
    const run = (o: object) => ({ role: 'test', ok: false, endedAt: 'x', summary: '× a fails', ...o }) as never;
    assert.deepEqual(stillFailing([run({}), run({ role: 'fix', ok: true, summary: '' })]), [{ name: 'a fails' }]);
    assert.deepEqual(stillFailing([run({}), run({ ok: true, summary: 'fine' })]), [], 'a later run passed');
    assert.deepEqual(stillFailing([run({ endedAt: null })]), [], 'still running');
    assert.deepEqual(stillFailing([]), []);
  });

  it('says what usually helps by where it stopped, and nothing for a task that is not stuck', () => {
    assert.match(stuckHelp(task({ state: 'stuck', resumeState: 'fixing', fixRounds: 3 }) as never)!, /fix rounds run out/);
    assert.match(stuckHelp(task({ state: 'stuck', resumeState: 'planning' }) as never)!, /plan could not be written/);
    assert.match(stuckHelp(task({ state: 'stuck', resumeState: 'building' }) as never)!, /retry picks the task up/);
    assert.equal(stuckHelp(task() as never), null);
  });

  it('the gate’s sentence can be followed to the rule, other reasons cannot', () => {
    assert.equal(taskWhy(open('needs_you'), pr())!.rule, true);
    assert.equal(taskWhy(detail({ state: 'stuck' }))!.rule, undefined);
  });
});
