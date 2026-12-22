import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { keepLines, planParts, planRole } from '../lib/plan.ts';
import { attention, proofTiles, shotViews, testGroups } from '../lib/proof.ts';
import { prHeading } from '../lib/prHeading.ts';
import { ranWith, runName, runTotals } from '../lib/runs.ts';

const receipt = { command: 'npm test', ok: true, exitCode: 0, seconds: 2, counts: { passed: 9, failed: 0, skipped: 1 }, changedTests: { files: [], names: ['adds'] }, tail: '', testedTree: 't', changedByTests: [] };
const step = (n: number, status: string) => ({ step: n, text: `Step ${n}`, status, where: [], tests: [] });
const proof = (o: object = {}) => ({ taskId: 1, commit: 'abc', receipt, checklist: [step(1, 'done'), { ...step(2, 'changed'), reason: 'Simpler.' }], hasSteps: true, deviations: [], screenshots: { shots: [], problems: [], checked: 2 }, createdAt: '', ...o }) as never;
const finding = (o: object) => ({ severity: 'minor', message: 'No test for the timer. It is untested.', ...o }) as never;

describe('proof tab', () => {
  it('answers in four tiles', () => {
    const t = proofTiles(proof(), [finding({ debate: 'agreed' }), finding({ debate: 'downgraded' })]);
    assert.deepEqual(t.map((x) => x.value), ['9 passed', '2 of 2', 'No layout issues', '2 minor']);
    assert.equal(t[1].detail, '1 changed on purpose');
    assert.equal(t[3].detail, '1 agreed · 1 downgraded');
  });

  it('never reads a failed or missing run as passed', () => {
    assert.equal(proofTiles(proof({ receipt: { ...receipt, ok: false, counts: null } }), [])[0].tone, 'stuck');
    assert.equal(proofTiles(proof({ commit: null }), [])[0].tone, 'needs');
    assert.equal(proofTiles(proof({ receipt: null }), [])[0].value, 'Not run');
  });

  it('lists what is worth a look, leaving out what the challenger talked down', () => {
    const a = attention(proof(), [finding({ debate: 'agreed' }), finding({ debate: 'downgraded', message: 'Small thing.' })]);
    assert.deepEqual(a.map((x) => x.kind), ['changed', 'finding', 'skipped']);
    assert.equal(a[1].title, 'No test for the timer.');
    assert.match(a[1].text, /^It is untested\. Minor\./);
    assert.deepEqual(attention(proof({ checklist: [step(1, 'done')], receipt: { ...receipt, counts: null } }), []), []);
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
    assert.equal(prHeading(d('needs_you'))?.badge, 'Ready for your review');
    assert.equal(prHeading(d('auto_merging'))?.you, false);
    assert.equal(prHeading(d('needs_you', [{ endedAt: null }])), null);
  });
});
