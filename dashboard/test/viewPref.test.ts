import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readView, VIEW_KEY } from '../lib/viewPref.ts';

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
