import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildPrompt, fixPrompt, parsePlan, parseReview, planPrompt, reviewPrompt } from '../src/agents/prompts.ts';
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
    const p = parsePlan(`## Plan\nDo it.\n\n${fence({ files: ['src/a.ts', 'test/a.test.ts'] })}`);
    assert.deepEqual(p.files, ['src/a.ts', 'test/a.test.ts']);
    assert.equal(p.markdown, '## Plan\nDo it.');
  });

  it('uses the last JSON block', () => {
    const p = parsePlan(`x\n${fence({ files: ['old.ts'] })}\nmore\n${fence({ files: ['new.ts'] })}`);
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
    assert.deepEqual(r, { summary: 'ok', findings: [{ severity: 'minor', message: 'naming' }] });
    assert.throws(() => parseReview(fence({ summary: 's', findings: [{ severity: 'urgent', message: 'x' }] })), /no review JSON/);
    assert.throws(() => parseReview('All good!'), /no review JSON/);
  });
});
