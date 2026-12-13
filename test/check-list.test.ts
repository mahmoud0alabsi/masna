import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkList } from '../src/hosts/check-list.ts';
import { GATE_CHECK } from '../src/config.ts';

describe('live check list', () => {
  it('merges check runs and statuses, skips the gate, keeps the newest run per name', () => {
    const list = checkList(
      [
        { name: 'test', status: 'completed', conclusion: 'failure', id: 1 },
        { name: 'test', status: 'completed', conclusion: 'success', id: 5 },
        { name: 'lint', status: 'in_progress', conclusion: null, id: 2 },
        { name: 'docs', status: 'completed', conclusion: 'skipped', id: 3 },
        { name: 'e2e', status: 'completed', conclusion: 'timed_out', id: 4 },
        { name: GATE_CHECK, status: 'completed', conclusion: 'success', id: 9 },
      ],
      [
        { context: 'ci/legacy', state: 'failure' },
        { context: 'ci/wait', state: 'pending' },
        { context: GATE_CHECK, state: 'success' },
      ],
    );
    assert.deepEqual(list, [
      { name: 'test', state: 'success' },
      { name: 'lint', state: 'pending' },
      { name: 'docs', state: 'neutral' },
      { name: 'e2e', state: 'failure' },
      { name: 'ci/legacy', state: 'failure' },
      { name: 'ci/wait', state: 'pending' },
    ]);
  });
});
