import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseReview, reviewPrompt } from '../src/agents/prompts.ts';
import { BODY_LIMIT, purposeOf, renderPrBody, type PrBodyInput } from '../src/tasks/pr-body.ts';
import type { Finding, Task } from '../src/tasks/types.ts';

const task: PrBodyInput['task'] = {
  id: 42, num: 42, body: 'Users want to download their transactions.\n\nMore detail here.', plan: '### What will change and why\nAdd a CSV export.\n\n### Approach\nStream it.',
  linearKey: null, linearUrl: null, approvedVia: 'dashboard', fixRounds: 0,
};
const receipt = { command: 'npm test', ok: true, exitCode: 0, seconds: 3, counts: { passed: 128, failed: 0, skipped: 0 }, changedTests: { files: [], names: ['a', 'b'] }, tail: '', testedTree: 't', changedByTests: [] };
const f = (priority: 1 | 2 | 3 | 4 | 5, message: string, extra: Partial<Finding> = {}): Finding => ({ severity: priority >= 4 ? 'blocking' : 'minor', priority, message, ...extra });
const body = (o: Partial<PrBodyInput> = {}) =>
  renderPrBody({ task, approver: 'octo', draft: false, review: { summary: 'Looks right.' }, findings: [], receipt, testedCommit: 'abc1234def', ...o });

describe('PR description', () => {
  it('opens with the verdict, the purpose and what changed; the rest is folded', () => {
    const out = body({ review: { summary: 'Looks right.', purpose: 'People cannot take their transactions anywhere.', changes: ['New Export CSV button', ''] }, planSteps: 3, planFiles: 2, proof: '## Proof of work — for commit abc1234\n\n### Tests  ✅' });
    const order = ['> ✅ **Ready for you.** Tests pass, review found nothing.', '## What this PR is for', 'People cannot take', '## What changed', '- New Export CSV button', '**Tests** ✅ 128 passed on `abc1234` (2 new or changed)', '<summary><b>Plan</b> · 3 steps · 2 files</summary>', '<summary><b>Full review</b> · no findings</summary>', '<summary><b>Proof of work</b> · commit abc1234 · tests, plan checklist</summary>', '<sub>Opened by Masna for task #42. Plan approved by octo (dashboard).</sub>'];
    let at = -1;
    for (const s of order) {
      const i = out.indexOf(s);
      assert.ok(i > at, `"${s}" comes next`);
      at = i;
    }
    assert.doesNotMatch(out, /## Needs your attention|## Blocking/, 'no empty sections');
    assert.doesNotMatch(out, /^- $/m, 'empty change bullets are dropped');
    assert.doesNotMatch(out, /## Proof of work/, 'the proof heading moves into the fold title');
  });

  it('falls back to the plan, then the task, for what the PR is for', () => {
    assert.equal(purposeOf(task), 'Add a CSV export.');
    assert.equal(purposeOf({ ...task, plan: '## Steps\n1. x' }), 'Users want to download their transactions.');
    assert.equal(purposeOf({ body: '', plan: null }), null);
    assert.doesNotMatch(body({ task: { ...task, body: '', plan: null } }), /What this PR is for/);
  });

  it('puts blocking findings first on a draft, the rest under Also worth a look', () => {
    const out = body({
      draft: true, task: { ...task, fixRounds: 3 },
      findings: [f(5, 'Anyone can export another account\nmore lines of evidence', { file: 'app/route.ts', lines: [9, 31] }), f(3, 'Unknown category exports nothing'), f(2, 'Rename x')],
      blob: (file, lines) => `https://x/${file}#L${lines?.[0]}`,
    });
    assert.match(out, /^> ⛔ \*\*Draft: needs you before it can merge\.\*\* 1 blocking finding still open after 3 fix rounds\. Tests pass\./);
    assert.match(out, /## Blocking: fix these before merging\n\n- ⛔ \*\*Anyone can export another account\*\* P5\. \(\[route\.ts:9-31\]\(https:\/\/x\/app\/route\.ts#L9\)\)\n  <details>/);
    assert.match(out, /## Also worth a look\n\n- ⚠️ \*\*Unknown category exports nothing\*\* P3\./);
    assert.ok(out.indexOf('## Blocking') < out.indexOf('## Also worth a look'));
    assert.doesNotMatch(out.split('<details>\n<summary><b>Plan')[0], /Rename x/, 'P2 and below stay in the full review');
    assert.match(out, /<summary><b>Full review<\/b> · 3 findings \(1 blocking, 1 P3, 1 P2\), 3 fix rounds<\/summary>[\s\S]*Rename x/);
  });

  it('lists changes from the plan, proof gaps and a capped number of findings', () => {
    const many = Array.from({ length: 7 }, (_, i) => f(3, `finding ${i}`));
    const out = body({ findings: many, deviations: [{ step: 2, reason: 'already escaped' }], testedCommit: null, shots: { error: 'timed out' } });
    assert.match(out, /^> ✅ \*\*Ready for you\.\*\* Tests pass, nothing blocking from review\./);
    assert.match(out, /## Needs your attention/);
    assert.equal((out.match(/- ⚠️ \*\*finding/g) ?? []).length, 5);
    assert.match(out, /…and 2 more in \*\*Full review\*\* below\./);
    assert.match(out, /✏️ \*\*Changed from the plan, step 2:\*\* already escaped/);
    assert.match(out, /The tests did not run on this exact commit/);
    assert.match(out, /The visual check did not run:\*\* timed out/);
    assert.match(out, /\*\*Tests\*\* ✅ 128 passed, not on this commit/);
  });

  it('says why a draft with nothing blocking is a draft', () => {
    assert.match(body({ draft: true }), /^> ⚠️ \*\*Draft: too big for Masna to review\.\*\* A person needs to read it\./);
  });

  it('shows local CI and screens in the proof line', () => {
    const out = body({
      localCi: { jobs: [{ id: 'l', name: 'lint', workflow: 'ci', ok: true }, { id: 'b', name: 'build', workflow: 'ci', ok: true }, { id: 'd', name: 'deploy', workflow: 'ci', ok: null, skipped: 'secrets' }] },
      shots: { shots: [], problems: [], notes: [], checked: 2 },
    });
    assert.match(out, /\*\*Local CI\*\* ✅ lint, build · \*\*Screens\*\* ✅ 2 checked/);
  });

  it('names the Linear issue and a workflow start in the footer', () => {
    const out = body({ task: { ...task, linearKey: 'ENG-7', linearUrl: 'https://linear.app/x/ENG-7', approvedVia: 'workflow' } });
    assert.match(out, /<sub>Opened by Masna for \[ENG-7\]\(https:\/\/linear\.app\/x\/ENG-7\)\. Plan started without waiting for approval/);
  });

  it('keeps agent text from breaking the layout', () => {
    const out = body({ review: { summary: 's', purpose: 'Line one\n## Not a heading <script>', changes: ['a\n| b |'] } });
    assert.match(out, /Line one ## Not a heading &lt;script&gt;/);
    assert.doesNotMatch(out, /^## Not a heading/m);
  });

  it('drops the proof from the description when it is too long for GitHub', () => {
    const out = body({ proof: `## Proof of work\n\n${'p'.repeat(70_000)}` });
    assert.ok(out.length <= BODY_LIMIT);
    assert.match(out, /Proof of work is too long for the PR description/);
    assert.match(out, /^> ✅/, 'the top stays');
  });
});

describe('review answer for the PR description', () => {
  const fence = (o: unknown) => '```json\n' + JSON.stringify(o) + '\n```';
  it('reads purpose and changes, and ignores them when malformed', () => {
    const r = parseReview(fence({ summary: 's', purpose: ' For people who export. ', changes: ['One', 3, ' '], findings: [] }));
    assert.equal(r.purpose, 'For people who export.');
    assert.deepEqual(r.changes, ['One']);
    const bad = parseReview(fence({ summary: 's', purpose: 7, changes: 'x', findings: [] }));
    assert.equal(bad.purpose, undefined);
    assert.equal(bad.changes, undefined);
  });

  it('asks the reviewer for them', () => {
    const t = { id: 1, title: 'x', body: '', plan: '' } as unknown as Task;
    assert.match(reviewPrompt(t, 'diff', { ok: true, output: '' }), /"purpose": one to three plain sentences[\s\S]*"changes": two to four short bullets/);
  });
});
