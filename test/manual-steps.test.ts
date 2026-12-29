import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parsePlanLimits, planLimits } from '../src/agents/prompts.ts';
import { newSteps, stepsPending } from '../src/tasks/manual-steps.ts';

const fence = (o: unknown) => '```json\n' + JSON.stringify(o) + '\n```';

describe('manual steps', () => {
  const limits = parsePlanLimits(fence({
    manual_steps: [
      'Add the DEPLOY_KEY secret on GitHub.',
      { step: 'Add the CI workflow.', files: ['./.github/workflows/ci.yml'] },
      { step: 'Change the Masna policy.', files: ['.masna/policy.yml'] },
      { step: 'Escape the folder.', files: ['.github/../src/a.ts'] },
    ],
  }));

  it('Masna prepares only steps whose files are all CI configuration', () => {
    assert.deepEqual(limits.manual, ['Add the DEPLOY_KEY secret on GitHub.', 'Add the CI workflow.', 'Change the Masna policy.', 'Escape the folder.']);
    assert.deepEqual(newSteps(limits).map((s) => [s.status, s.files]), [['yours', []], ['todo', ['.github/workflows/ci.yml']], ['yours', []], ['yours', []]]);
  });

  it('the plan says which steps Masna prepares and which stay with the person', () => {
    const md = planLimits(limits);
    assert.match(md, /### Steps Masna prepares for your approval[\s\S]*Add the CI workflow/);
    assert.match(md, /### Your manual steps[\s\S]*DEPLOY_KEY/);
  });

  it('a step waiting to be prepared or approved holds an automatic merge', () => {
    assert.equal(stepsPending(newSteps(limits)), true);
    assert.equal(stepsPending(newSteps(limits).map((s) => ({ ...s, status: 'done' as const }))), false);
    assert.equal(stepsPending(newSteps({ manual: ['Add a secret.'], deletes: [] })), false);
  });
});
