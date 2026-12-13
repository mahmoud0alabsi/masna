import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cn } from '../lib/utils.ts';

describe('cn', () => {
  it('merges Tailwind classes so the last one wins, and drops false values', () => {
    assert.equal(cn('px-2', 'px-4'), 'px-4');
    assert.equal(cn('a', false && 'b', 'c'), 'a c');
  });
});
