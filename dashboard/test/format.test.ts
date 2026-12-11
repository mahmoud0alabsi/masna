import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ago, elapsed, signalLabel, usd } from '../lib/format.ts';

const at = (ms: number) => new Date(ms).toISOString();

describe('formatting', () => {
  it('elapsed', () => {
    assert.equal(elapsed(at(0), 45_000), '45s');
    assert.equal(elapsed(at(0), 192_000), '3m 12s');
    assert.equal(elapsed(at(0), 2 * 3600_000 + 5 * 60_000), '2h 05m');
    assert.equal(elapsed(at(10_000), 0), '0s');
  });
  it('ago', () => {
    assert.equal(ago(at(0), 30_000), 'just now');
    assert.equal(ago(at(0), 4 * 60_000), '4 min ago');
    assert.equal(ago(at(0), 3 * 3600_000), '3 h ago');
    assert.equal(ago(at(0), 2 * 86400_000), '2 d ago');
  });
  it('labels and money', () => {
    assert.equal(signalLabel('running'), 'Running');
    assert.equal(signalLabel('needs_person'), 'Needs you');
    assert.equal(signalLabel('broke_main'), 'Broke main');
    assert.equal(signalLabel('done'), 'Done');
    assert.equal(signalLabel('idle'), 'Waiting');
    assert.equal(usd(null), '—');
    assert.equal(usd(1.234), '$1.23');
    assert.equal(usd(0.004), '$0.004');
  });
});
