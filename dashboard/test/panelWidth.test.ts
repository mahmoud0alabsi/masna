import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clampWidth, PANEL_MAX, PANEL_MIN, readPanel } from '../lib/panelWidth.ts';

describe('clampWidth', () => {
  it('keeps a width that fits', () => assert.equal(clampWidth(480, 1600), 480));
  it('never goes below the minimum', () => assert.equal(clampWidth(100, 1600), PANEL_MIN));
  it('never goes past the maximum or 60% of the window', () => {
    assert.equal(clampWidth(2000, 3000), PANEL_MAX);
    assert.equal(clampWidth(700, 1000), 600);
  });
  it('keeps the minimum on a narrow window', () => assert.equal(clampWidth(500, 400), PANEL_MIN));
});

describe('readPanel', () => {
  it('falls back when nothing or junk is saved', () => {
    assert.deepEqual(readPanel(null, 416), { width: 416, collapsed: false });
    assert.deepEqual(readPanel('{oops', 416), { width: 416, collapsed: false });
    assert.deepEqual(readPanel('{"width":"wide"}', 416), { width: 416, collapsed: false });
  });
  it('reads a saved width and collapse', () => assert.deepEqual(readPanel('{"width":520,"collapsed":true}', 416), { width: 520, collapsed: true }));
});
