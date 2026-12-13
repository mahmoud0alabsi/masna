import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { coalesce } from '../lib/coalesce.ts';

describe('coalesce', () => {
  it('runs once at a time, and folds every call made meanwhile into one more run', async () => {
    let runs = 0;
    let release: () => void = () => {};
    const job = () => {
      runs++;
      return new Promise<void>((r) => (release = r));
    };
    const go = coalesce(job);
    go();
    go();
    go();
    go();
    assert.equal(runs, 1);
    release();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(runs, 2);
    release();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(runs, 2);
  });
  it('keeps going after a failed run', async () => {
    let runs = 0;
    const go = coalesce(async () => {
      runs++;
      throw new Error('boom');
    });
    go();
    await new Promise((r) => setTimeout(r, 0));
    go();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(runs, 2);
  });
});
