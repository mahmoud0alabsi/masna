import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readTasksView, readView, TASKS_VIEW_KEY, VIEW_KEY } from '../lib/viewPref.ts';

describe('home view preference', () => {
  it('defaults to the list, and keeps cards when saved', () => {
    assert.equal(VIEW_KEY, 'sf:home-view');
    assert.equal(readView(null), 'list');
    assert.equal(readView('cards'), 'cards');
    assert.equal(readView('list'), 'list');
  });
  it('falls back to the list for an unknown or corrupt value', () => {
    assert.equal(readView('grid'), 'list');
    assert.equal(readView('{"x":1}'), 'list');
  });
});

describe('tasks view preference', () => {
  it('defaults to the board, and keeps the list when saved', () => {
    assert.equal(TASKS_VIEW_KEY, 'sf:tasks-view');
    assert.equal(readTasksView(null), 'board');
    assert.equal(readTasksView('list'), 'list');
    assert.equal(readTasksView('board'), 'board');
    assert.equal(readTasksView('cards'), 'board');
  });
});
