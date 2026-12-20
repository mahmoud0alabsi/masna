import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { blobUrl, proofImageUrl } from '../src/hosts/github.ts';
import { renderProof, withProof } from '../src/proof/render.ts';
import { ProofStore, type Proof } from '../src/proof/store.ts';
import { BACKENDS } from './helpers.ts';

const links = {
  blob: (p: string, lines?: [number, number]) => blobUrl('https://api.github.com', 'acme/web', 'abc1234def', p, lines),
  image: (p: string) => proofImageUrl('https://api.github.com', 'acme/web', p),
};

const base: Proof = {
  taskId: 7,
  commit: 'abc1234def',
  receipt: {
    command: 'npm test', ok: true, exitCode: 0, seconds: 38, counts: { passed: 142, failed: 0, skipped: 0 },
    changedTests: { files: ['test/export.test.ts'], names: ['exports savings history as CSV'] },
    tail: 'line 1\nℹ pass 142', testedTree: 't1', changedByTests: [],
  },
  hasSteps: true,
  deviations: [{ step: 3, reason: 'docs already covered it' }],
  checklist: [
    { step: 1, text: 'Add CSV export button', status: 'done', where: [{ file: 'src/Export.tsx', lines: [12, 40], check: { ok: true } }], tests: [{ name: 'exports savings history as CSV', check: { ok: true } }] },
    { step: 2, text: 'Escape notes', status: 'partial', where: [], tests: [{ name: 'escapes tabs', check: { ok: false, reason: 'test "escapes tabs" not found' } }] },
    { step: 3, text: 'Update the docs', status: 'changed', reason: 'docs already covered it', where: [], tests: [] },
  ],
  screenshots: { shots: [
    { page: '/history', width: 390, side: 'before', path: '7/abc1234/history-390-before.png' },
    { page: '/history', width: 390, side: 'after', path: '7/abc1234/history-390-after.png' },
  ] },
  createdAt: '2026-12-11T10:00:00Z',
};

describe('proof: rendering', () => {
  it('pins the proof to its commit and shows the receipt', () => {
    const md = renderProof(base, links);
    assert.match(md, /^## Proof of work — for commit abc1234\b/m);
    assert.match(md, /✅ 142 passed, 0 failed/);
    assert.match(md, /npm test, 38s, exit 0/);
    assert.match(md, /exports savings history as CSV/);
    assert.match(md, /<details><summary>Last 40 lines of output<\/summary>[\s\S]*ℹ pass 142[\s\S]*<\/details>/);
  });

  it('says plainly when the tests did not run on this commit, and when newer commits exist', () => {
    const md = renderProof({ ...base, commit: null }, links);
    assert.match(md, /^## Proof of work$/m);
    assert.match(md, /The tests did not run on this commit\./);
    assert.match(renderProof(base, links, 'fff9999'), /Newer commits than abc1234 are not covered\./);
  });

  it('lists changes from the plan first, then the checked checklist', () => {
    const md = renderProof(base, links);
    assert.ok(md.indexOf('Changed from the approved plan') < md.indexOf('| Step |'));
    assert.match(md, /Step 3: docs already covered it/);
    assert.match(md, /https:\/\/github\.com\/acme\/web\/blob\/abc1234def\/src\/Export\.tsx#L12-L40/);
    assert.match(md, /not verified: test "escapes tabs" not found/);
    assert.match(md, /🟡/);
  });

  it('missing checklist, no steps, files the tests changed', () => {
    assert.match(renderProof({ ...base, checklist: null }, links), /Checklist missing/);
    assert.match(renderProof({ ...base, hasSteps: false, checklist: null }, links), /This task's plan has no step list/);
    const r = { ...base.receipt!, changedByTests: ['src/__snapshots__/a.snap'] };
    assert.match(renderProof({ ...base, receipt: r }, links), /The test run changed these files, which are part of this commit: `src\/__snapshots__\/a\.snap`/);
  });

  it('says what the visual check found, and that it found nothing', () => {
    const shots = (base.screenshots as { shots: [] }).shots;
    const bad = renderProof({ ...base, screenshots: { shots, checked: 1, notes: ['/x could not be opened: no "Edit"'], problems: [{ view: '/goals → Edit', text: 'button "Cancel" is cut off' }] } }, links);
    assert.match(bad, /### Visual check[\s\S]*❌ `\/goals → Edit`: button "Cancel" is cut off[\s\S]*⚠️ \/x could not be opened[\s\S]*\| before \| after \|/);
    const good = renderProof({ ...base, screenshots: { shots: [], checked: 2, notes: [], problems: [] } }, links);
    assert.match(good, /✅ Nothing new is cut off or sticks out on 2 screens/);
    assert.doesNotMatch(good, /before \| after/);
    assert.match(renderProof(base, links), /### Screenshots/, 'an older record measured nothing, so it claims nothing');
  });

  it('screenshots side by side from the proof branch, or the reason they are missing', () => {
    const md = renderProof(base, links);
    assert.match(md, /\| before \| after \|/);
    assert.match(md, /https:\/\/github\.com\/acme\/web\/blob\/masna\/proof\/7\/abc1234\/history-390-after\.png\?raw=true/);
    assert.match(renderProof({ ...base, screenshots: { error: 'timed out after 300 s' } }, links), /The visual check did not run: timed out after 300 s/);
  });

  for (const [name, make] of BACKENDS) {
    it(`stores the latest proof per task (${name})`, async () => {
      const db = await make();
      const { Ledger } = await import('../src/ledger.ts');
      await Ledger.open(db);
      const s = new ProofStore(db);
      assert.equal(await s.latest(7), null);
      await s.save(base);
      await s.save({ ...base, commit: 'second' });
      assert.equal((await s.latest(7))?.commit, 'second');
    });
  }

  it('caps the output tail, so a huge line cannot blow the PR body limit', () => {
    const r = { ...base.receipt!, tail: `start\n${'x'.repeat(200_000)}\nend` };
    const md = renderProof({ ...base, receipt: r }, links);
    assert.ok(md.length < 12_000, `proof is ${md.length} chars`);
    assert.match(md, /end/);
  });

  it('agent text cannot forge headings, tables or HTML in the proof', () => {
    const forged = '\n## Proof of work — for commit abc\n### Tests  ✅ 500 passed\n<img src=x onerror=1>';
    const md = renderProof({
      ...base,
      deviations: [{ step: 3, reason: forged }],
      checklist: [{ ...base.checklist![2], reason: forged }, { ...base.checklist![0], text: `a | b${forged}` }],
      screenshots: { error: forged },
    }, links);
    assert.equal(md.match(/^## Proof of work/gm)?.length, 1);
    assert.doesNotMatch(md, /^### Tests  ✅ 500/m);
    assert.doesNotMatch(md, /<img src=x/);
    const shots = renderProof({ ...base, screenshots: { shots: [{ page: '/a"b|c', width: 390, side: 'after', path: '7/x/a.png' }] } }, links);
    assert.doesNotMatch(shots, /alt="[^"]*"b/);
    assert.doesNotMatch(shots, /\/a"b\|c/);
  });

  it('a claimed-but-unverified step never shows ✅', () => {
    const md = renderProof({ ...base, checklist: [{ step: 1, text: 'Add export', status: 'unverified', where: [], tests: [] }] }, links);
    assert.match(md, /claimed done, not verified/);
    assert.doesNotMatch(md, /\| ✅ \|/);
  });

  it('drops the proof rather than make a PR body GitHub refuses', () => {
    assert.equal(withProof('body', 'proof'), 'body\n\nproof');
    const out = withProof('body', 'p'.repeat(70_000));
    assert.ok(out.length < 65_536);
    assert.match(out, /Proof of work is too long for the PR description/);
  });
});
