import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { autoHeight, clampHeight, CANVAS_MIN_HEIGHT, startColumnX, storedHeight } from '../lib/canvasSize.ts';
import { LAYOUT } from '../lib/layout.ts';

describe('canvas size', () => {
  it('the automatic height follows the tallest column, within bounds', () => {
    assert.equal(autoHeight(1), CANVAS_MIN_HEIGHT);
    assert.ok(autoHeight(6) > autoHeight(3));
    assert.equal(autoHeight(100), 640);
  });

  it('a dragged height stays between the minimum and the window', () => {
    assert.equal(clampHeight(100, 900), CANVAS_MIN_HEIGHT);
    assert.equal(clampHeight(500, 900), 500);
    assert.equal(clampHeight(2000, 900), 900 - 140);
    assert.equal(clampHeight(500, 300), CANVAS_MIN_HEIGHT); // a tiny window never goes below the minimum
    assert.equal(clampHeight(500.6, 900), 501);
  });

  it('a remembered height is read back only when it is a sane number', () => {
    assert.equal(storedHeight('520', 900), 520);
    assert.equal(storedHeight('5000', 900), 760);
    for (const bad of [null, '', 'abc', '-3', '0', 'NaN', 'Infinity']) assert.equal(storedHeight(bad, 900), null, String(bad));
  });

  it('the view starts at the first column that has work in it', () => {
    const col = LAYOUT.colWidth + LAYOUT.colGap;
    assert.equal(startColumnX([2 * col, 3 * col, 2 * col]), 2 * col);
    assert.equal(startColumnX([]), 0);
  });
});
