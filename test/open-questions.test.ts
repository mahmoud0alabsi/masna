import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hasOpenQuestions } from '../src/tasks/open-questions.ts';

describe('open questions in a plan', () => {
  it('finds a question', () => {
    assert.equal(hasOpenQuestions('### Approach\nx\n### Open questions\n- Lock cancelled events? Plan: no.\n## Steps\n1. a'), true);
  });

  it('is false without the part, with an empty one, "None", or a combined risks part', () => {
    for (const plan of ['## Steps\n1. a', '### Open questions\n\n## Steps\n1. a', '### Open questions\n- None.\n', '### Risks and open questions\n- size', '```\n### Open questions\n- x\n```']) {
      assert.equal(hasOpenQuestions(plan), false, plan);
    }
  });
});
