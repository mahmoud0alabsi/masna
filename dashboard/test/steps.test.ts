import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { codeRuns, stepParts } from '../lib/steps.ts';

describe('a manual step', () => {
  it('reads a short lead-in as the title', () => {
    assert.deepEqual(stepParts('Add the CI check: in the `lint` job, run `x: y`.'), { title: 'Add the CI check', body: 'In the `lint` job, run `x: y`.' });
    assert.deepEqual(stepParts('Set the secret in GitHub. It is read by the deploy job.'), { title: 'Set the secret in GitHub', body: 'It is read by the deploy job.' });
  });

  it('keeps a text without one whole', () => {
    assert.deepEqual(stepParts('Run `make: all` once'), { title: 'Run `make: all` once', body: '' });
  });

  it('marks what is between backticks', () => {
    assert.deepEqual(codeRuns('run `a b` then'), [{ text: 'run ', code: false }, { text: 'a b', code: true }, { text: ' then', code: false }]);
    assert.deepEqual(codeRuns('a ` b'), [{ text: 'a ` b', code: false }]);
  });
});
