import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { eventLabel } from '../lib/events.ts';

describe('ledger event labels', () => {
  it('labels ledger events plainly, and keeps unknown types', () => {
    assert.equal(eventLabel('gate.decision'), 'Gate decided');
    assert.equal(eventLabel('enforce.merged'), 'Merged by factory');
    assert.equal(eventLabel('task.unprotected_push'), 'Pushed without branch protection');
    assert.equal(eventLabel('revert.clean'), 'Merge stayed green');
    assert.equal(eventLabel('task.created'), 'Task created');
    assert.equal(eventLabel('something.new'), 'something.new');
  });
});
