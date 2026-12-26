import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { scrollEdges, scrollToShow } from '../lib/scrollEdges.ts';

describe('a row that scrolls sideways in its own box', () => {
  it('hints at the edges that hide more', () => {
    assert.deepEqual(scrollEdges(0, 300, 300), { left: false, right: false }, 'it all fits');
    assert.deepEqual(scrollEdges(0, 300, 900), { left: false, right: true });
    assert.deepEqual(scrollEdges(200, 300, 900), { left: true, right: true });
    assert.deepEqual(scrollEdges(600, 300, 900), { left: true, right: false });
    assert.deepEqual(scrollEdges(599.5, 300, 900), { left: true, right: false }, 'half a pixel short of the end is the end');
  });

  it('scrolls only as far as it takes to show a part', () => {
    assert.equal(scrollToShow(0, 300, 900, 40, 120), 0, 'already in view');
    assert.equal(scrollToShow(0, 300, 900, 280, 360), 60, 'cut off on the right');
    assert.equal(scrollToShow(0, 300, 900, 280, 360, 24), 84, 'with room for the hint');
    assert.equal(scrollToShow(400, 300, 900, 100, 180, 24), 76, 'off to the left');
    assert.equal(scrollToShow(0, 300, 900, 820, 900, 24), 600, 'never past the end');
    assert.equal(scrollToShow(100, 300, 900, 0, 60, 24), 0, 'never before the start');
    assert.equal(scrollToShow(0, 300, 900, 400, 800), 400, 'wider than the box: from its start');
    assert.equal(scrollToShow(50, 300, 300, 0, 300), 0, 'nothing to scroll');
  });
});
