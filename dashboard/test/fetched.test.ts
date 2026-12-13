import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fetchedFor } from '../lib/fetched.ts';

describe('fetched data per path', () => {
  it('never hands out data or an error that belongs to another path', () => {
    const stored = { path: '/api/tasks/9', data: { id: 9 }, error: null };
    assert.deepEqual(fetchedFor(stored, '/api/tasks/12'), { data: null, error: null, loading: true });
    assert.deepEqual(fetchedFor({ path: '/api/tasks/9', data: null, error: 'gone' }, '/api/tasks/12'), { data: null, error: null, loading: true });
  });

  it('hands out the stored result for its own path', () => {
    assert.deepEqual(fetchedFor({ path: '/a', data: { ok: 1 }, error: null }, '/a'), { data: { ok: 1 }, error: null, loading: false });
    assert.deepEqual(fetchedFor({ path: '/a', data: null, error: 'boom' }, '/a'), { data: null, error: 'boom', loading: false });
    assert.deepEqual(fetchedFor({ path: null, data: null, error: null }, null), { data: null, error: null, loading: false });
  });
});
