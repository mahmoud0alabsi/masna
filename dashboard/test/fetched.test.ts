import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fetchedFor, remember } from '../lib/fetched.ts';

describe('fetched data per path', () => {
  it('never hands out data or an error that belongs to another path', () => {
    const stored = { path: '/api/tasks/9', data: { id: 9 }, error: null };
    assert.deepEqual(fetchedFor(stored, '/api/tasks/12'), { data: null, error: null, loading: true, refreshing: false });
    assert.deepEqual(fetchedFor({ path: '/api/tasks/9', data: null, error: 'gone' }, '/api/tasks/12'), { data: null, error: null, loading: true, refreshing: false });
  });

  it('hands out the stored result for its own path', () => {
    assert.deepEqual(fetchedFor({ path: '/a', data: { ok: 1 }, error: null }, '/a'), { data: { ok: 1 }, error: null, loading: false, refreshing: false });
    assert.deepEqual(fetchedFor({ path: '/a', data: null, error: 'boom' }, '/a'), { data: null, error: 'boom', loading: false, refreshing: false });
    assert.deepEqual(fetchedFor({ path: null, data: null, error: null }, null), { data: null, error: null, loading: false, refreshing: false });
  });
});

describe('answers kept for a path opened before', () => {
  it('shows the kept answer at once while the path is fetched again', () => {
    const stored = { path: '/api/tasks/9', data: { id: 9 }, error: null };
    assert.deepEqual(fetchedFor(stored, '/api/tasks/12', { id: 12 }), { data: { id: 12 }, error: null, loading: false, refreshing: true });
    assert.deepEqual(fetchedFor({ path: '/a', data: null, error: 'boom' }, '/a', { id: 1 }), { data: { id: 1 }, error: 'boom', loading: false, refreshing: false }, 'a failed refetch keeps it, with the error');
    assert.deepEqual(fetchedFor({ path: '/a', data: { id: 2 }, error: null }, '/a', { id: 1 }).data, { id: 2 }, 'the fresh answer wins');
  });

  it('forgets the path used longest ago once past the limit', () => {
    const kept = new Map<string, number>();
    remember(kept, '/a', 1, 2);
    remember(kept, '/b', 2, 2);
    remember(kept, '/a', 3, 2);
    remember(kept, '/c', 4, 2);
    assert.deepEqual([...kept], [['/a', 3], ['/c', 4]]);
  });
});
