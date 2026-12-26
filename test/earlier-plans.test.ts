import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addEarlierPlan, lastNote, MAX_EARLIER_PLANS, MAX_PLAN_TEXT, parseEarlierPlans, replacedWhy, type EarlierPlan } from '../src/tasks/earlier-plans.ts';

const plan = (n: number, more: Partial<EarlierPlan> = {}): EarlierPlan => ({ markdown: `plan ${n}`, files: [`f${n}.ts`], planHash: `h${n}`, writtenAt: null, replacedAt: `2026-01-0${n}T00:00:00.000Z`, why: 'again', ...more });

describe('earlier plans', () => {
  it('keeps the newest first, and only the last few', () => {
    let list: EarlierPlan[] = [];
    for (let n = 1; n <= 7; n++) list = addEarlierPlan(list, plan(n));
    assert.equal(list.length, MAX_EARLIER_PLANS);
    assert.deepEqual(list.map((p) => p.markdown), ['plan 7', 'plan 6', 'plan 5', 'plan 4', 'plan 3']);
  });

  it('cuts a plan that is far too long and says so, and caps its files and note', () => {
    const [big] = addEarlierPlan([], plan(1, { markdown: 'x'.repeat(MAX_PLAN_TEXT + 10), files: Array.from({ length: 400 }, (_, i) => `f${i}`), why: 'asked', note: 'n'.repeat(5000) }));
    assert.deepEqual([big.markdown.length, big.cut, big.files.length, big.note!.length], [MAX_PLAN_TEXT, true, 300, 4000]);
    const [small] = addEarlierPlan([], plan(2));
    assert.equal('cut' in small, false);
    assert.equal('note' in small, false);
  });

  it('reads the newest round of the person’s notes', () => {
    assert.equal(lastNote('First\n\n---\n\nSecond round'), 'Second round');
    assert.equal(lastNote('Only one'), 'Only one');
    assert.equal(lastNote(null), undefined);
  });

  it('says why the plan before the newest went, from the events between the two', () => {
    const e = (type: string, ts: string) => ({ type, ts });
    const base = [e('task.planned', '03'), e('task.planning', '02')];
    assert.deepEqual(replacedWhy([e('task.planned', '09'), e('task.revise_requested', '08'), ...base]), { why: 'asked', writtenAt: '03' });
    assert.deepEqual(replacedWhy([e('task.planned', '09'), e('task.plan_stale', '08'), e('task.synced', '07'), ...base]), { why: 'request', writtenAt: '03' });
    // A plan written again after a Retry has neither between them.
    assert.deepEqual(replacedWhy([e('task.planned', '09'), e('task.retried', '08'), ...base]), { why: 'again', writtenAt: '03' });
    // What happened before the older plan does not count.
    assert.equal(replacedWhy([e('task.planned', '09'), e('task.planned', '05'), e('task.revise_requested', '04'), ...base]).why, 'again');
    // The newest reason wins when both are there.
    assert.equal(replacedWhy([e('task.planned', '09'), e('task.revise_requested', '08'), e('task.plan_stale', '07'), ...base]).why, 'asked');
    // An old ledger without the first plan's event still answers.
    assert.deepEqual(replacedWhy([e('task.planned', '09'), e('task.plan_stale', '08')]), { why: 'request', writtenAt: null });
  });

  it('reads an empty record as no plans', () => {
    assert.deepEqual(parseEarlierPlans(null), []);
    assert.deepEqual(parseEarlierPlans(''), []);
  });
});
