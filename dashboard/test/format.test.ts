import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ago, durationText, elapsed, signalLabel, usd, sourceLabel, spendText } from '../lib/format.ts';

const at = (ms: number) => new Date(ms).toISOString();

describe('formatting', () => {
  it('durationText says how long a task took', () => {
    assert.equal(durationText(42_000), '42s');
    assert.equal(durationText(5 * 60_000 + 9_000), '5m');
    assert.equal(durationText(3 * 3600_000 + 7 * 60_000), '3h 7m');
    assert.equal(durationText(2 * 86_400_000 + 5 * 3600_000), '2d 5h');
    assert.equal(durationText(-5), '—');
    assert.equal(durationText(Number.NaN), '—');
  });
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

  it('say spend in dollars and flag unpriced calls', () => {
    assert.equal(spendText({ usd: 1.5, unknownTokens: 0, unknownCalls: 0, calls: 3 }), '$1.50');
    assert.equal(spendText({ usd: 1.5, unknownTokens: 12000, unknownCalls: 1, calls: 3 }), '$1.50 + 12,000 tokens, price unknown');
    assert.equal(spendText({ usd: 0, unknownTokens: 500, unknownCalls: 2, calls: 2 }), '500 tokens, price unknown');
    assert.equal(sourceLabel('build'), 'Coding agent');
    assert.equal(sourceLabel('other'), 'Other');
  });
});
