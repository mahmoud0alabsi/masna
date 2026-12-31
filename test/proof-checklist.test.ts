import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { changedLines, checklistFindings, testNameIndex, verifyChecklist } from '../src/proof/checklist.ts';
import { isTestFile } from '../src/proof/receipt.ts';
import type { ChecklistClaim } from '../src/tasks/types.ts';

const patch = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,3 +1,5 @@',
  ' one',
  '+two',
  ' three',
  '+four',
  '+five',
  ' six',
].join('\n');
const steps = ['Add export', 'Escape notes', 'Update docs'];
const ctx = { patch, testNameExists: (n: string) => n === 'exports CSV' };
const claim = (c: Partial<ChecklistClaim> & { step: number }): ChecklistClaim => ({ status: 'done', where: [], tests: [], ...c });

describe('proof: checklist', () => {
  it('reads changed line ranges from hunks, merging adjacent lines', () => {
    assert.deepEqual(changedLines(patch).get('src/a.ts'), [[2, 2], [4, 5]]);
  });

  it('a claim backed by changed lines and a real test is verified', () => {
    const rows = verifyChecklist(steps, [claim({ step: 1, where: [{ file: 'src/a.ts', lines: [1, 2] }], tests: ['exports CSV'] })], [], ctx)!;
    assert.equal(rows[0].status, 'done');
    assert.deepEqual(rows[0].where[0].check, { ok: true });
    assert.deepEqual(rows[0].tests[0].check, { ok: true });
  });

  it('says why a claim could not be verified', () => {
    const rows = verifyChecklist(steps, [
      claim({ step: 1, where: [{ file: 'src/b.ts', lines: [1, 2] }, { file: 'src/a.ts', lines: [200, 210] }], tests: ['escapes tabs'] }),
    ], [], ctx)!;
    assert.deepEqual(rows[0].where.map((w) => w.check), [
      { ok: false, reason: 'file not changed by this PR' },
      { ok: false, reason: 'lines 200-210 are not changed lines' },
    ]);
    assert.deepEqual(rows[0].tests[0].check, { ok: false, reason: 'test "escapes tabs" not found' });
  });

  it('"changed" needs a deviation with a reason; a step with no claim is missing', () => {
    const rows = verifyChecklist(steps, [claim({ step: 1, status: 'changed' }), claim({ step: 2, status: 'changed' })], [{ step: 1, reason: 'merged into step 2' }], ctx)!;
    assert.equal(rows[0].status, 'changed');
    assert.equal(rows[0].reason, 'merged into step 2');
    assert.equal(rows[1].status, 'not_done');
    assert.equal(rows[2].status, 'missing');
    assert.equal(rows[2].text, 'Update docs');
  });

  it('takes a configured check command Masna saw pass as proof of the step that asks for it', () => {
    const steps = ['Run `npm run lint`', 'Run the build', 'Run `npm run e2e`'];
    const claims = steps.map((_, i) => claim({ step: i + 1 }));
    const rows = verifyChecklist(steps, claims, [], { ...ctx, checks: [{ command: 'npm run lint', ok: true }, { command: 'npm run build', ok: true }, { command: 'npm run e2e', ok: false }] })!;
    assert.deepEqual(rows.map((r) => r.status), ['done', 'done', 'unverified']);
  });

  it('no checklist at all is null (the proof says "Checklist missing")', () => {
    assert.equal(verifyChecklist(steps, null, [], ctx), null);
  });

  it('not done blocks; missing and partial are minor; done and changed say nothing', () => {
    const rows = verifyChecklist(steps, [claim({ step: 1, status: 'not_done' }), claim({ step: 2, status: 'partial' })], [], ctx)!;
    const f = checklistFindings(rows);
    assert.deepEqual(f, [
      { severity: 'blocking', priority: 4, message: 'Plan step 1 not done: Add export' },
      { severity: 'minor', priority: 2, message: 'Plan step 2 only partly done: Escape notes' },
      { severity: 'minor', priority: 2, message: 'Plan step 3 was not mentioned by the reviewer: Update docs' },
    ]);
    assert.deepEqual(checklistFindings(verifyChecklist(['a'], [claim({ step: 1, where: [{ file: 'src/a.ts', lines: [2, 2] }] })], [], ctx)!), []);
  });

  it('a step that only runs the tests is verified by the factory\'s own passing run of that command', () => {
    const run = ['Run `npm test && npm run typecheck`', 'Run the tests', 'Run `npm run lint`', 'Add export'];
    const claims = [1, 2, 3, 4].map((step) => claim({ step }));
    const rows = verifyChecklist(run, claims, [], { ...ctx, ran: { command: 'npm test && npm run typecheck', ok: true } })!;
    assert.deepEqual(rows.map((r) => r.status), ['done', 'done', 'unverified', 'unverified'], 'lint was not run; a code step still needs evidence');
    assert.equal(rows[0].reason, 'Masna ran `npm test && npm run typecheck` and it passed.');
    assert.deepEqual(checklistFindings(rows).map((f) => f.message), [
    ]);
    const failed = verifyChecklist(run, claims, [], { ...ctx, ran: { command: 'npm test && npm run typecheck', ok: false } })!;
    assert.equal(failed[0].status, 'unverified', 'a failing run proves nothing');
    assert.equal(verifyChecklist(run, claims, [], ctx)![0].status, 'unverified', 'no run, no evidence');
  });

  it('finds test names in the repository test files only', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-names-'));
    fs.mkdirSync(path.join(dir, 'test'));
    fs.mkdirSync(path.join(dir, 'node_modules', 'x', 'test'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'test', 'a.test.ts'), "it('exports CSV', () => {});");
    fs.writeFileSync(path.join(dir, 'src.ts'), "it('only in source', () => {});");
    fs.writeFileSync(path.join(dir, 'node_modules', 'x', 'test', 'b.test.js'), "it('in a dependency', () => {});");
    const has = testNameIndex(dir, isTestFile);
    assert.ok(has('exports CSV'));
    assert.ok(!has('only in source'));
    assert.ok(!has('in a dependency'));
  });

  it('done is only shown as done when at least one claim checks out and none fail', () => {
    const rows = verifyChecklist(steps, [
      claim({ step: 1 }),
      claim({ step: 2, where: [{ file: 'src/a.ts', lines: [2, 2] }], tests: ['made up'] }),
      claim({ step: 3, where: [{ file: 'src/a.ts', lines: [4, 5] }], tests: ['exports CSV'] }),
    ], [], ctx)!;
    assert.deepEqual(rows.map((r) => r.status), ['unverified', 'unverified', 'done']);
    assert.deepEqual(checklistFindings(rows), [], 'what could not be shown is a note on the checklist, not a finding');
  });

  it('one unknown test name beside a real one does not undo a step, though wrong lines do', () => {
    const rows = verifyChecklist(steps, [
      claim({ step: 1, where: [{ file: 'src/a.ts', lines: [1, 2] }], tests: ['generated', 'exports CSV'] }),
      claim({ step: 2, tests: ['generated', 'exports CSV'] }),
      claim({ step: 3, where: [{ file: 'src/b.ts', lines: [1, 2] }], tests: ['exports CSV'] }),
    ], [], ctx)!;
    assert.deepEqual(rows.map((r) => r.status), ['done', 'done', 'unverified']);
    assert.equal(rows[0].tests[0].check.ok, false, 'the wrong name is still shown as not found');
  });

  it('a not-done step the builder changed on purpose is shown as changed', () => {
    const rows = verifyChecklist(steps, [claim({ step: 2, status: 'not_done' })], [{ step: 2, reason: 'not needed' }], ctx)!;
    assert.equal(rows[1].status, 'changed');
    assert.equal(rows[1].reason, 'not needed');
  });

  it('a line range too wide to mean anything is not verified', () => {
    const rows = verifyChecklist(steps, [claim({ step: 1, where: [{ file: 'src/a.ts', lines: [1, 99999] }] })], [], ctx)!;
    assert.deepEqual(rows[0].where[0].check, { ok: false, reason: 'lines 1-99999 are too wide a range to check' });
  });

  it('a wide range is verified when the change added most of it, as with a new test file', () => {
    const body = Array.from({ length: 250 }, (_, i) => `+line ${i}`).join('\n');
    const patch = `diff --git a/test/big.test.ts b/test/big.test.ts\n--- /dev/null\n+++ b/test/big.test.ts\n@@ -0,0 +1,250 @@\n${body}`;
    const rows = verifyChecklist(steps, [claim({ step: 1, where: [{ file: 'test/big.test.ts', lines: [1, 250] }] })], [], { ...ctx, patch })!;
    assert.equal(rows[0].where[0].check.ok, true);
    assert.equal(rows[0].status, 'done');
  });

  it('test names must match a whole test name, not a piece of one', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-exact-'));
    fs.mkdirSync(path.join(dir, 'test'));
    fs.writeFileSync(path.join(dir, 'test', 'a.test.ts'), "it('exports CSV', () => { const returns = 1; });\ndef test_parse_rows():\n");
    const has = testNameIndex(dir, isTestFile);
    assert.ok(has('exports CSV'));
    assert.ok(has('test_parse_rows'));
    assert.ok(!has('CSV'));
    assert.ok(!has('returns'));
  });
});
