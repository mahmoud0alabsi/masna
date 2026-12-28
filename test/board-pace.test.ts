import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { boardWaitMs } from '../src/board/pace.ts';

const now = Date.parse('2026-12-28T12:00:00Z');
const limit = (remaining: number, resetIn = 30 * 60_000) => ({ remaining, limit: 5000, resetAt: now + resetIn });

describe('how soon the board is checked again', () => {
  it('is 15 seconds while there are requests to spare, or GitHub did not say', () => {
    assert.equal(boardWaitMs(null, 15_000, now), 15_000);
    assert.equal(boardWaitMs(limit(4800), 15_000, now), 15_000);
  });

  it('slows to a minute under a fifth of the limit, and waits out the hour when it is nearly gone', () => {
    assert.equal(boardWaitMs(limit(900), 15_000, now), 60_000);
    assert.equal(boardWaitMs(limit(100), 15_000, now), 15 * 60_000);
    assert.equal(boardWaitMs(limit(0, 4 * 60_000), 15_000, now), 4 * 60_000);
  });

  it('is back to normal once the limit has reset', () => {
    assert.equal(boardWaitMs(limit(0, -1), 15_000, now), 15_000);
  });
});
