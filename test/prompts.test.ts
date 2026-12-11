import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildPrompt, fixPrompt, parseDeviations, parsePlan, parseReview, planPrompt, reviewPrompt } from '../src/agents/prompts.ts';
import type { Task } from '../src/tasks/types.ts';

const task = { id: 3, title: 'Add CSV export', body: 'Users want CSV', plan: 'Plan text', reviseNotes: null } as unknown as Task;
const fence = (o: unknown) => '```json\n' + JSON.stringify(o) + '\n```';

describe('prompts', () => {
  it('carries the task, the plan and revise notes', () => {
    assert.match(planPrompt(task, null), /Add CSV export[\s\S]*Users want CSV/);
    assert.match(planPrompt(task, 'keep old API'), /keep old API/);
    assert.match(buildPrompt(task), /Plan text/);
    assert.match(reviewPrompt(task, 'diff --git a/x', { ok: false, output: 'FAIL x' }), /FAIL x/);
    assert.match(fixPrompt(task, [{ severity: 'blocking', file: 'a.ts', message: 'null check' }]), /a\.ts[\s\S]*null check/);
  });

  it('tells plan and review agents to end with a JSON block', () => {
    assert.match(planPrompt(task, null), /```json/);
    assert.match(reviewPrompt(task, '', { ok: true, output: '' }), /```json/);
  });
});

describe('parsing agent output', () => {
  it('splits a plan into markdown and the files it will touch', () => {
    const p = parsePlan(`## Plan\nDo it.\n## Steps\n1. Do it\n\n${fence({ files: ['src/a.ts', 'test/a.test.ts'], steps: ['Do it'] })}`);
    assert.deepEqual(p.files, ['src/a.ts', 'test/a.test.ts']);
    assert.equal(p.markdown, '## Plan\nDo it.\n## Steps\n1. Do it');
  });

  it('uses the last JSON block', () => {
    const p = parsePlan(`x\n## Steps\n1. a\n${fence({ files: ['old.ts'] })}\nmore\n${fence({ files: ['new.ts'], steps: ['a'] })}`);
    assert.deepEqual(p.files, ['new.ts']);
  });

  it('refuses output without plan JSON', () => {
    assert.throws(() => parsePlan('I could not finish.'), /no plan JSON/);
    assert.throws(() => parsePlan(fence({ nope: 1 })), /no plan JSON/);
    assert.throws(() => parsePlan(`## Plan\n${fence({ files: [] })}`), /no files/);
    assert.throws(() => parsePlan(fence({ files: ['a.ts'] })), /no plan text/);
  });

  it('reads review findings and refuses anything else', () => {
    const r = parseReview(`Looks mostly fine.\n${fence({ summary: 'ok', findings: [{ severity: 'minor', message: 'naming' }] })}`);
    assert.deepEqual(r, { summary: 'ok', findings: [{ severity: 'minor', message: 'naming' }], checklist: null });
    assert.throws(() => parseReview(fence({ summary: 's', findings: [{ severity: 'urgent', message: 'x' }] })), /no review JSON/);
    assert.throws(() => parseReview('All good!'), /no review JSON/);
  });
});

describe('proof: plan steps, deviations, checklist', () => {
  const plan = (steps: string[], md = '## Steps\n1. Add CSV export button\n2. Escape notes', extra: object = {}) =>
    `### What will change\nCSV.\n\n${md}\n\n${fence({ files: ['src/a.ts'], steps, ...extra })}`;

  it('reads steps and pages from the plan', () => {
    const p = parsePlan(plan(['Add CSV export button', 'Escape notes'], undefined, { pages: ['/history', 'x', '/a', '/b', '/c', '/d', '/e', '/f'] }));
    assert.deepEqual(p.steps, ['Add CSV export button', 'Escape notes']);
    assert.deepEqual(p.pages, ['/history', '/a', '/b', '/c', '/d', '/e']);
  });

  it('refuses a plan whose JSON steps do not match its ## Steps list', () => {
    assert.throws(() => parsePlan(plan(['Add CSV export button', 'Something else'])), /## Steps/);
    assert.throws(() => parsePlan(plan(['Add CSV export button', 'Escape notes'], 'no list here')), /## Steps/);
    assert.throws(() => parsePlan(plan([])), /## Steps/);
    const many = [...Array(13)].map((_, i) => `s${i + 1}`);
    assert.throws(() => parsePlan(plan(many, `## Steps\n${many.map((s, i) => `${i + 1}. ${s}`).join('\n')}`)), /## Steps/);
  });

  it('reads deviations leniently', () => {
    assert.deepEqual(parseDeviations('no json'), []);
    assert.deepEqual(parseDeviations(`done\n${fence({ deviations: [{ step: 2, reason: 'not needed' }, { step: 'x' }] })}`), [{ step: 2, reason: 'not needed' }]);
  });

  it('reads the review checklist, and a bad one is null without failing the review', () => {
    const checklist = [{ step: 1, status: 'done', where: [{ file: 'src/a.ts', lines: [3, 9] }], tests: ['exports CSV'] }];
    assert.deepEqual(parseReview(fence({ summary: 's', findings: [], checklist })).checklist, checklist);
    const bad = parseReview(fence({ summary: 's', findings: [{ severity: 'minor', message: 'x' }], checklist: 'oops' }));
    assert.equal(bad.checklist, null);
    assert.equal(bad.findings.length, 1);
    assert.equal(parseReview(fence({ summary: 's', findings: [] })).checklist, null);
  });

  it('the build and fix prompts list the steps and ask for deviations; review asks for a checklist', () => {
    const steps = ['Add CSV export button', 'Escape notes'];
    assert.match(buildPrompt(task, steps), /1\. Add CSV export button[\s\S]*"deviations"/);
    assert.match(fixPrompt(task, [], steps), /2\. Escape notes[\s\S]*"deviations"/);
    assert.match(reviewPrompt(task, '', { ok: true, output: '' }, steps, [{ step: 2, reason: 'merged into 1' }]), /merged into 1[\s\S]*"checklist"/);
    assert.match(planPrompt(task, null), /## Steps[\s\S]*"steps"/);
  });
});
