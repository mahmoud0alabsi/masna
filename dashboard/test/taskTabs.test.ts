import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { keepLines, planParts, planRole } from '../lib/plan.ts';
import { followAnchor } from '../lib/tasks.ts';
import { gateVerdict, hasProof, proofGroups, proofMark, proofProblems, proofSummary, shotViews, testGroups } from '../lib/proof.ts';
import { prHeading } from '../lib/prHeading.ts';
import { ranWith, runName, runTotals } from '../lib/runs.ts';

const receipt = { command: 'npm test', ok: true, exitCode: 0, seconds: 2, counts: { passed: 9, failed: 0, skipped: 1 }, changedTests: { files: [], names: ['adds'] }, tail: '', testedTree: 't', changedByTests: [] };
const step = (n: number, status: string) => ({ step: n, text: `Step ${n}`, status, where: [], tests: [] });
const proof = (o: object = {}) => ({ taskId: 1, commit: 'abc', receipt, checklist: [step(1, 'done'), { ...step(2, 'changed'), reason: 'Simpler.' }], hasSteps: true, deviations: [], screenshots: { shots: [], problems: [], checked: 2 }, createdAt: '', ...o }) as never;

describe('proof tab', () => {
  const d = (p: object | null = proof(), o: object = {}) => ({ proof: p, pr: { state: 'open', checksLive: true, checks: [], gate: { tier: 'high', verdict: 'needs_human' }, waiting: 'needs_you' }, ...o }) as never;

  it('says each group in one line', () => {
    const s = proofSummary(d(proof(), { tests: { phase: 'locked', red: 'failed', cases: [{}, {}], restored: [] } }));
    assert.deepEqual(s.tests, { text: '9 passed · 0 failed · 1 skipped', tone: 'ok' });
    assert.deepEqual(s.plan, { text: '2 of 2 steps done · 1 changed on purpose', tone: 'you' });
    assert.deepEqual(s.screens, { text: 'No layout issues · 2 screens checked', tone: 'ok' });
    assert.deepEqual(s.first, { text: '2 tests · locked · failed before the change', tone: 'ok' });
    assert.deepEqual(s.gate, { text: 'high risk · needs a person', tone: 'bad' });
    assert.equal(s.checks, null, 'GitHub reported no checks');
    assert.deepEqual(proofSummary(d(null, { pr: null })), { tests: null, checks: null, first: null, screens: null, plan: null, gate: null });
    assert.equal(proofSummary(d(proof({ screenshots: null }))).screens, null, 'no visual check, no group');
    const checks = [{ name: 'a', state: 'success' }, { name: 'b', state: 'failure' }];
    assert.deepEqual(proofSummary(d(proof(), { pr: { state: 'open', checksLive: true, checks, gate: null } })).checks, { text: '1 of 2 checks failing on GitHub', tone: 'bad' });
  });

  it('never reads a failed or missing run as passed', () => {
    assert.deepEqual(proofSummary(d(proof({ receipt: { ...receipt, ok: false, exitCode: 1, counts: null } }))).tests, { text: 'Failed with exit 1', tone: 'bad' });
    assert.deepEqual(proofSummary(d(proof({ receipt: { ...receipt, ok: false, counts: { passed: 6, failed: 3, skipped: 0 } } }))).tests, { text: '3 failed · 6 passed · 0 skipped', tone: 'bad' });
    assert.equal(proofSummary(d(proof({ commit: null }))).tests!.tone, 'you');
    assert.equal(proofSummary(d(proof({ receipt: null }))).tests!.text, 'Skipped: no test command in the policy');
  });

  it('lists what a person must know before deciding, and nothing when all is well', () => {
    const said = (x: never) => proofProblems(x).map((q) => `${q.bad ? 'bad' : 'look'}: ${q.text}`);
    assert.deepEqual(proofProblems(d()), []);
    assert.deepEqual(proofProblems(d(null, { pr: null })), []);
    const bad = proof({
      receipt: { ...receipt, ok: false, counts: { passed: 6, failed: 3, skipped: 0 }, changedByTests: ['a.snap'] },
      screenshots: { shots: [], problems: [{ view: '/', text: 'cut off' }], checked: 2 },
      checklist: [step(1, 'done'), step(2, 'not_done')],
    });
    assert.deepEqual(said(d(bad)), ['bad: 3 tests failed in the last run.', 'bad: The test run changed files.', 'bad: The visual check found 1 layout issue.', 'look: 1 plan step is not shown as done.']);
    assert.deepEqual(said(d(proof({ commit: null, screenshots: { error: 'no browser' }, checklist: null }))), ['look: The tests did not run on the pushed commit.', 'look: The visual check did not run.', 'look: The reviewer gave no plan checklist.']);
    const failing = { state: 'open', checksLive: true, checks: [{ name: 'ci', state: 'failure' }], gate: null };
    assert.deepEqual(said(d(proof(), { pr: { ...failing, waiting: 'needs_you' } })), ['bad: 1 check is failing on GitHub.']);
    assert.deepEqual(said(d(proof(), { pr: { ...failing, waiting: 'ci_failing' } })), [], 'the box already leads with failing CI');
  });

  it('marks the tab with the test count, or with what is wrong in its colour', () => {
    assert.deepEqual(proofMark(d()), { text: '9 pass', tone: 'faint' });
    assert.deepEqual(proofMark(d(proof({ receipt: { ...receipt, counts: null } }))), { text: 'pass', tone: 'faint' });
    assert.deepEqual(proofMark(d(proof({ receipt: { ...receipt, ok: false, counts: { passed: 6, failed: 3, skipped: 0 } } }))), { text: '3 failed', tone: 'bad' });
    assert.deepEqual(proofMark(d(proof({ receipt: { ...receipt, ok: false, counts: null }, screenshots: { shots: [], problems: [{ view: '/', text: 'x' }], checked: 1 } }))), { text: '2 problems', tone: 'bad' });
    assert.deepEqual(proofMark(d(proof({ commit: null, screenshots: { error: 'x' } }))), { text: '2 to check', tone: 'you' }, 'not shown to be right, but nothing failed');
    assert.equal(proofMark(d(proof({ receipt: null }))), null);
    assert.equal(proofMark(d(null)), null);
  });

  it('keeps old records’ test names, and names screens by the last thing done', () => {
    assert.deepEqual(testGroups(receipt.changedTests), [{ suite: null, file: null, names: ['adds'] }]);
    assert.deepEqual(shotViews([{ page: '/ → Add → Undo', width: 1280 }, { page: '/ → Add → Undo', width: 390 }]), [{ page: '/ → Add → Undo', label: 'Undo', widths: [390, 1280] }]);
  });
});

describe('plan and request tabs', () => {
  it('splits a plan at its headings, not at ones inside code', () => {
    const p = planParts('### What will change and why\nA.\n```\n# not a heading\n```\n## Risks and open questions\n- b\n## Steps\n1. c');
    assert.deepEqual(p.map((x) => planRole(x.title)), ['summary', 'questions', 'steps']);
    assert.match(p[0].body, /# not a heading/);
    assert.deepEqual(planParts('just text'), [{ title: '', body: 'just text' }]);
  });

  it('keeps typed line breaks without breaking lists', () => {
    assert.equal(keepLines('one\ntwo\n\n* a\n* b'), 'one  \ntwo\n\n* a\n* b');
  });
});

describe('runs tab and PR heading', () => {
  const r = (o: object) => ({ id: 1, role: 'ci', runner: 'act', startedAt: '2026-12-12T10:00:00Z', endedAt: '2026-12-12T10:01:00Z', usage: null, ...o }) as never;

  it('names runs and leaves stopped ones out of the totals', () => {
    assert.equal(runName(r({})), 'Local CI');
    assert.equal(ranWith(r({ runner: 'opencode', usage: { model: 'opencode/deepseek' } })), 'OpenCode · deepseek');
    assert.equal(runTotals([r({}), r({ stopped: true }), r({ role: 'review' })], 0).checkMs, 60_000);
  });

  it('says who an open PR waits on, only when nothing runs', () => {
    const d = (waiting: string, runs: object[] = []) => ({ task: { state: 'pr_open', prNumber: 3 }, pr: { state: 'open', waiting, checks: [], checksLive: true }, runs }) as never;
    assert.equal(prHeading(d('needs_you'))?.badge, 'Review and merge');
    assert.equal(prHeading(d('auto_merging'))?.you, false);
    assert.equal(prHeading(d('needs_you', [{ endedAt: null }])), null);
  });
});

describe('what the Proof tab holds', () => {
  const pr = (o: object = {}) => ({ state: 'open', checksLive: true, checks: [], gate: { tier: 'high', verdict: 'needs_human' }, ...o });
  const d = (o: object) => ({ proof: null, pr: null, tests: null, ...o }) as never;

  it('has a group for each kind of evidence the task has, and none for the gate or the pull request', () => {
    assert.deepEqual(proofGroups(d({ proof: proof(), pr: pr(), tests: { phase: 'locked' } }), 'pr_open'), { tests: true, checks: true, first: true, screens: true, plan: true });
    assert.deepEqual(proofGroups(d({ proof: proof({ screenshots: null }) }), 'done'), { tests: true, checks: false, first: false, screens: false, plan: true });
    assert.equal(proofGroups(d({ tests: { phase: 'written' } }), 'test_review').first, false, 'tests that wait for the person are on Review');
    assert.equal(proofGroups(d({ pr: pr({ state: 'merged' }) }), 'done').checks, false, 'checks are listed only while the pull request is open');
  });

  it('is there only when there is evidence: a pull request alone is not', () => {
    assert.equal(hasProof(d({ pr: pr({ state: 'merged' }) }), 'done'), false);
    assert.equal(hasProof(d({ pr: pr({ checksLive: false, gate: null }) }), 'pr_open'), false);
    assert.equal(hasProof(d({ pr: pr() }), 'pr_open'), true, 'the checks GitHub reports are evidence');
    assert.equal(hasProof(d({ proof: proof() }), 'done'), true);
    assert.equal(hasProof(d({}), 'building'), false);
  });

  it('says the gate’s verdict in a line for the Review tab', () => {
    assert.deepEqual(gateVerdict(d({ pr: pr() })), { text: 'High risk · needs a person', tone: 'bad' });
    assert.equal(gateVerdict(d({ pr: pr({ gate: null }) })), null);
    assert.equal(gateVerdict(d({})), null);
  });
});

describe('a link to a part of the page', () => {
  const page = (hash: string, search = '?tab=timeline') => {
    const at = { pathname: '/p/demo/tasks/1', search, hash };
    const history = { state: { kept: true }, replaced: [] as unknown[], replaceState(state: unknown, _: string, url: string) { this.replaced.push([state, url]); at.hash = ''; } };
    return { location: at, history };
  };
  it('opens the part\'s tab and lets go of the address, so the same link works again', () => {
    const w = page('#findings');
    const opened: string[] = [];
    assert.equal(followAnchor(w, (t) => opened.push(t)), 'findings');
    assert.deepEqual(opened, ['review']);
    assert.deepEqual(w.history.replaced, [[{ kept: true }, '/p/demo/tasks/1?tab=timeline']]);
  });
  it('leaves an address that names no part alone', () => {
    const w = page('#elsewhere');
    assert.equal(followAnchor(w, () => assert.fail()), null);
    assert.deepEqual(w.history.replaced, []);
  });
});
