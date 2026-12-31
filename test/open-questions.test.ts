import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hasOpenQuestions } from '../src/tasks/open-questions.ts';

describe('open questions in a plan', () => {
  it('finds a question', () => {
    assert.equal(hasOpenQuestions('### Approach\nx\n### Open questions\n- Lock cancelled events? Plan: no.\n## Steps\n1. a'), true);
  });

  it('reads "N/A" and "None, ..." as nothing to ask, and "None of ...?" as a question', () => {
    for (const none of ['None', 'N/A', '- N/A.', 'None, everything is clear.', 'None - the task says it all.']) {
      assert.equal(hasOpenQuestions(`### Open questions\n${none}\n`), false, none);
    }
    assert.equal(hasOpenQuestions('### Open questions\n- None of the pages link here. Add one? Plan: no.'), true);
  });

  it('is false without the part, with an empty one, "None", or a combined risks part', () => {
    for (const plan of ['## Steps\n1. a', '### Open questions\n\n## Steps\n1. a', '### Open questions\n- None.\n', '### Risks and open questions\n- size', '```\n### Open questions\n- x\n```']) {
      assert.equal(hasOpenQuestions(plan), false, plan);
    }
  });
});
