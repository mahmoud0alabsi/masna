import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { tasksTarget } from '../lib/tasksMoved.ts';

describe('tasksTarget', () => {
  it('goes straight to the only project', () => {
    assert.equal(tasksTarget('tasks', [{ id: 'nest egg' }]), '/p/nest%20egg/tasks');
    assert.equal(tasksTarget('newTask', [{ id: 'web' }]), '/p/web/tasks/new');
  });
  it('asks which project when there are none or several', () => {
    assert.equal(tasksTarget('tasks', []), null);
    assert.equal(tasksTarget('tasks', [{ id: 'a' }, { id: 'b' }]), null);
  });
});
