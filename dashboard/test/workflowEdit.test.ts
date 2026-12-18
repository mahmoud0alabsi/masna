import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { WorkflowView } from '@api/types.ts';
import { customized, dirty, draftOf, pickPreset, problems, setSetting, summaryLine, summarySteps, workflowPatch } from '../lib/workflowEdit.ts';

const STD = { buildTasks: true, planApproval: 'always', review: 'single', challenger: null, fixRounds: 2, blockAt: 4, screenshots: true, localCi: false, fixPrComments: false, ciFixRounds: 2, fixOwnPrCi: false, reviewOwnPrs: false, maxReviewLines: null } as const;
const view: WorkflowView = {
  preset: 'standard', name: 'Standard', summary: '', customized: [], hash: 'h', settings: { ...STD },
  stages: [], lockedBy: [], lockReason: null, editable: true,
  presets: [
    { id: 'standard', name: 'Standard', summary: '', settings: { ...STD } },
    { id: 'careful', name: 'Careful', summary: '', settings: { ...STD, review: 'debate', fixRounds: 3, fixPrComments: true, ciFixRounds: 3, localCi: true } },
    { id: 'fast', name: 'Fast', summary: '', settings: { ...STD, planApproval: 'skip-low-risk', fixRounds: 1, blockAt: 5, screenshots: false, ciFixRounds: 1 } },
    { id: 'review-only', name: 'Review only', summary: '', settings: { ...STD, buildTasks: false, review: 'debate', fixRounds: 0, screenshots: false, reviewOwnPrs: true, ciFixRounds: 0 } },
  ],
};

describe('workflow editor', () => {
  it('starts clean, and a preset with a change on top is customized and sends only that change', () => {
    const d0 = draftOf(view);
    assert.equal(dirty(view, d0), false);
    const d = setSetting(pickPreset(view, 'careful'), 'fixRounds', 4);
    assert.equal(dirty(view, d), true);
    assert.deepEqual(customized(view, d), ['fixRounds']);
    assert.deepEqual(workflowPatch(view, d), { workflow: { preset: 'careful', reset: true, settings: { fixRounds: 4 } } });
    assert.deepEqual(workflowPatch(view, pickPreset(view, 'fast')), { workflow: { preset: 'fast', reset: true } });
  });

  it('picking a preset drops changes made on top of the old one', () => {
    const d = pickPreset(view, 'fast');
    assert.deepEqual(customized(view, setSetting(d, 'fixRounds', 1)), []);
    assert.deepEqual(pickPreset(view, 'standard').settings, view.settings);
  });

  it('says what a task goes through', () => {
    assert.equal(summaryLine(view.settings), 'plan → you approve → build → one reviewer, P4 and up block → up to 2 fix rounds → screenshots → pull request → up to 2 CI fix rounds → the gate');
    assert.match(summaryLine(pickPreset(view, 'fast').settings), /low-risk plans start on their own.*P5 block → up to 1 fix round → pull request/);
    assert.match(summaryLine(pickPreset(view, 'review-only').settings), /No tasks are built/);
    assert.deepEqual(summarySteps(pickPreset(view, 'review-only').settings), []);
    assert.equal(summarySteps(view.settings)[0], 'plan');
    assert.equal(summarySteps(view.settings).at(-1), 'the gate');
    assert.ok(summarySteps(view.settings).includes('up to 2 CI fix rounds'));
    assert.deepEqual(problems({ ...view.settings, buildTasks: false, reviewOwnPrs: true, ciFixRounds: 1 }), ['Fixing failing CI needs building tasks on, or fixing CI on your PRs: set it to 0.']);
  });

  it('catches settings the engine would refuse', () => {
    assert.deepEqual(problems(view.settings), []);
    assert.match(problems({ ...view.settings, review: 'off' })[0], /Fix rounds need review/);
    assert.match(problems({ ...view.settings, buildTasks: false })[0], /does nothing/);
  });
});
