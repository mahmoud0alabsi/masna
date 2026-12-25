import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CHIP_TONE, chipClass, PILL_TAB, pillTab, riskChip, toneChip } from '../lib/chip.ts';

describe('chips', () => {
  it('colours a status by who acts or how it went', () => {
    assert.equal(toneChip('needs'), 'you');
    assert.equal(toneChip('stuck'), 'bad');
    assert.equal(toneChip('done'), 'ok');
    assert.equal(toneChip('working'), 'masna');
    assert.equal(toneChip('idle'), 'neutral');
  });

  it('colours risk: high is bad, medium is yours to look at, low is ok', () => {
    assert.equal(riskChip('high'), 'bad');
    assert.equal(riskChip('medium'), 'you');
    assert.equal(riskChip('low'), 'ok');
  });

  it('keeps an unknown or missing risk neutral', () => {
    assert.equal(riskChip('critical'), 'neutral');
    assert.equal(riskChip(null), 'neutral');
    assert.equal(riskChip(undefined), 'neutral');
  });

  it('pairs each colour with its own tint and never uses an old colour name', () => {
    for (const t of ['you', 'agent', 'masna', 'ok', 'bad'] as const) assert.equal(CHIP_TONE[t], `bg-${t}-bg text-${t}`);
    assert.match(chipClass(), /bg-sunk text-dim/);
    assert.match(chipClass('you'), /rounded-sm .*bg-you-bg text-you$/);
  });

  it('marks the open pill tab with the sunk surface and leaves the others dim', () => {
    assert.match(pillTab(true), /bg-sunk text-ink/);
    assert.doesNotMatch(pillTab(false), /bg-sunk/);
    assert.match(pillTab(false), /text-dim/);
    // A toggle carries the same open look behind its own data-state.
    for (const c of ['bg-sunk', 'text-ink', 'ring-1']) assert.ok(PILL_TAB.includes(`data-[state=on]:${c}`));
  });
});
