import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { carriedOver, emptyLog, recordRound } from '../src/tasks/finding-log.ts';
import type { Finding } from '../src/tasks/types.ts';

const f = (message: string, over: Partial<Finding> = {}): Finding => ({ severity: 'blocking', priority: 4, file: 'a.ts', message, ...over });
const round = (log: ReturnType<typeof emptyLog>, tree: string, review: Finding[], checks: Finding[] = [], earlier: [number, 'fixed' | 'open'][] = [], reviewed = true) =>
  recordRound(log, { at: `t-${tree}`, tree, reviewed, review, checks, earlier: new Map(earlier) });
const said = (log: ReturnType<typeof emptyLog>) => log.items.map((i) => [i.finding.message.split('\n')[0], i.raised, i.status, i.closed ?? null]);

describe('findings by round', () => {
  it('closes a finding only when the reviewer says it is fixed', () => {
    const one = round(emptyLog(), 'a', [f('leak'), f('typo')]);
    const two = round(one, 'b', [f('new one')], [], [[1, 'fixed']]);
    assert.deepEqual(said(two), [['leak', 1, 'fixed', 2], ['typo', 1, 'open', null], ['new one', 2, 'open', null]]);
    assert.deepEqual(carriedOver(one, new Map([[1, 'fixed']])).map((x) => x.message), ['typo'], 'what the reviewer did not call fixed is still there');
  });
  it('closes Masna\'s own check when it no longer fires, whatever its output said', () => {
    const one = round(emptyLog(), 'a', [], [f('Tests failed:\nline 1', { file: undefined })]);
    assert.deepEqual(said(round(one, 'b', [], [f('Tests failed:\nline 2', { file: undefined })])), [['Tests failed:', 1, 'open', null]]);
    assert.deepEqual(said(round(one, 'c', [], [])), [['Tests failed:', 1, 'fixed', 2]]);
    assert.equal(carriedOver(one, new Map()).length, 0, 'checks are run again, not carried');
  });
  it('keeps reviewer findings open through a round nobody reviewed', () => {
    const one = round(emptyLog(), 'a', [f('leak')]);
    assert.deepEqual(said(round(one, 'b', [], [], [[1, 'fixed']], false)), [['leak', 1, 'open', null]]);
  });
  it('records a review that runs again on the same code once', () => {
    const one = round(emptyLog(), 'a', [f('leak')]);
    const two = round(one, 'b', [f('slow')], [], [[1, 'fixed']]);
    const again = round(two, 'b', [f('slow')], [], [[1, 'fixed']]);
    assert.deepEqual(again, two);
  });
});
