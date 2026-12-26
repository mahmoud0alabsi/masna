import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clampPan, clampZoom, fitView, READ_ZOOM, gridOf, KEEP, MAX_ZOOM, MIN_ZOOM, nudge, pinchView, reveal, wheelPan, wheelZoom, zoomAbout, zoomStep, type View } from '../lib/canvasView.ts';

const FRAME = { w: 1000, h: 600 };
/** The point of the drawing that is under a point of the frame. */
const under = (v: View, at: { x: number; y: number }) => ({ x: (at.x - v.x) / v.k, y: (at.y - v.y) / v.k });
const near = (a: number, b: number, by = 1) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);

describe('fitting a drawing to its frame', () => {
  it('centres a drawing that is smaller than the frame, at life size', () => {
    assert.deepEqual(fitView({ w: 600, h: 300 }, FRAME), { x: 200, y: 150, k: 1 });
  });

  it('scales a larger drawing down to fit with room around it', () => {
    const v = fitView({ w: 1904, h: 700 }, FRAME, 24);
    assert.equal(v.k, 0.5, 'the width decides');
    assert.equal(v.x, 24);
    assert.equal(v.y, 125);
    const tall = fitView({ w: 500, h: 1104 }, FRAME, 24);
    assert.equal(tall.k, 0.5, 'or the height');
    assert.equal(tall.x, 375);
    assert.equal(tall.y, 24);
  });

  it('gives the same answer whichever view was there before: it depends on the two sizes only', () => {
    assert.deepEqual(fitView({ w: 1200, h: 500 }, FRAME), fitView({ w: 1200, h: 500 }, { ...FRAME }));
  });

  it('never goes under the smallest zoom: a huge drawing starts at its top left', () => {
    const v = fitView({ w: 9000, h: 4000 }, FRAME, 24);
    assert.equal(v.k, MIN_ZOOM);
    assert.equal(v.x, 24);
    assert.equal(v.y, 24);
  });
});

describe('zooming', () => {
  it('opens a wide drawing readable, from its beginning, while Fit still shows all of it', () => {
    const wide = { w: 1904, h: 300 };
    const whole = fitView(wide, FRAME, 24);
    assert.ok(whole.k < READ_ZOOM);
    const opened = fitView(wide, FRAME, 24, READ_ZOOM);
    assert.equal(opened.k, READ_ZOOM);
    assert.equal(opened.x, 24, 'the first steps, not the middle');
    assert.equal(opened.y, Math.round((FRAME.h - 300 * READ_ZOOM) / 2), 'still centred where it fits');
    assert.deepEqual(fitView({ w: 600, h: 300 }, FRAME, 24, READ_ZOOM), fitView({ w: 600, h: 300 }, FRAME), 'a drawing that fits is not touched');
  });

  it('keeps what is under the pointer under the pointer', () => {
    const at = { x: 640, y: 210 };
    let v: View = { x: 37, y: -52, k: 0.8 };
    const was = under(v, at);
    for (const k of [1, 1.37, 2, 0.62, 0.4, 1]) {
      v = zoomAbout(v, at, k);
      const now = under(v, at);
      // The corner is kept on whole pixels, so the point may be off by under one of them.
      near(now.x * v.k, was.x * v.k, 2);
      near(now.y * v.k, was.y * v.k, 2);
    }
  });

  it('stops at the limits', () => {
    assert.equal(clampZoom(5), MAX_ZOOM);
    assert.equal(clampZoom(0.01), MIN_ZOOM);
    assert.equal(zoomAbout({ x: 0, y: 0, k: 1 }, { x: 10, y: 10 }, 9).k, MAX_ZOOM);
    const v = { x: 12, y: 34, k: MAX_ZOOM };
    assert.deepEqual(zoomAbout(v, { x: 500, y: 300 }, 3), v, 'at the limit nothing moves');
  });

  it('steps through round levels, from wherever it is', () => {
    assert.equal(zoomStep(1, 1), 1.25);
    assert.equal(zoomStep(1, -1), 0.8);
    assert.equal(zoomStep(0.74, 1), 0.8);
    assert.equal(zoomStep(0.74, -1), 0.67);
    assert.equal(zoomStep(2, 1), 2);
    assert.equal(zoomStep(0.4, -1), 0.4);
  });

  it('turns a wheel notch into a step and a pinch into a stream of small ones', () => {
    near(wheelZoom(1, -100), 1.284, 0.001);
    assert.equal(wheelZoom(1, -100), wheelZoom(1, -50), 'one event never counts for more than half a notch');
    near(wheelZoom(1, 100), 0.779, 0.001);
    near(wheelZoom(1, -4), 1.02, 0.001);
    assert.equal(wheelZoom(MAX_ZOOM, -100), MAX_ZOOM);
    assert.equal(wheelZoom(MIN_ZOOM, 100), MIN_ZOOM);
  });

  it('pinch: the drawing grows with the gap and stays between the fingers', () => {
    const from = { view: { x: 100, y: 50, k: 1 }, mid: { x: 400, y: 300 }, gap: 200 };
    const was = under(from.view, from.mid);
    const v = pinchView(from, { x: 430, y: 280 }, 300);
    assert.equal(v.k, 1.5);
    const now = under(v, { x: 430, y: 280 });
    near(now.x, was.x);
    near(now.y, was.y);
    assert.equal(pinchView(from, from.mid, 2000).k, MAX_ZOOM);
    assert.deepEqual(pinchView(from, from.mid, 200), from.view, 'fingers that did not move change nothing');
  });
});

describe('moving', () => {
  const content = { w: 800, h: 400 };

  it('lets the drawing be dragged anywhere a corner of it still shows', () => {
    const v = { x: 300, y: 120, k: 1 };
    assert.equal(clampPan(v, content, FRAME), v, 'inside: untouched');
    assert.deepEqual(clampPan({ x: 5000, y: 5000, k: 1 }, content, FRAME), { x: FRAME.w - KEEP, y: FRAME.h - KEEP, k: 1 });
    assert.deepEqual(clampPan({ x: -5000, y: -5000, k: 1 }, content, FRAME), { x: KEEP - 800, y: KEEP - 400, k: 1 });
    assert.deepEqual(clampPan({ x: -5000, y: 0, k: 0.5 }, content, FRAME), { x: KEEP - 400, y: 0, k: 0.5 }, 'in the drawing’s size on screen');
  });

  it('a wheel over a drawing that fits is left to the page', () => {
    const v = fitView(content, FRAME);
    assert.deepEqual(wheelPan(v, 0, 120, content, FRAME), { view: v, used: false });
    assert.deepEqual(wheelPan(v, 0, -120, content, FRAME), { view: v, used: false });
    assert.deepEqual(wheelPan(v, 90, 0, content, FRAME), { view: v, used: false });
  });

  it('a wheel over a drawing larger than the frame moves it, and hands over to the page at its end', () => {
    // At 200% the drawing is 1600 by 800 in a 1000 by 600 frame.
    let v: View = { x: 24, y: 24, k: 2 };
    let r = wheelPan(v, 0, 100, content, FRAME);
    assert.deepEqual(r, { view: { x: 24, y: -76, k: 2 }, used: true });
    r = wheelPan(r.view, 0, 1000, content, FRAME);
    assert.equal(r.view.y, 600 - 24 - 800, 'stops with the drawing’s bottom edge in view');
    assert.equal(r.used, true);
    assert.equal(wheelPan(r.view, 0, 100, content, FRAME).used, false, 'at the end the page scrolls');
    assert.equal(wheelPan(v, 0, -100, content, FRAME).used, false, 'and at the start, upwards');
    v = wheelPan(v, 150, 0, content, FRAME).view;
    assert.equal(v.x, -126, 'sideways too');
  });

  it('a wheel never pushes a dragged-away drawing further, only back', () => {
    const away: View = { x: 400, y: 24, k: 2 };
    assert.equal(wheelPan(away, -100, 0, content, FRAME).used, false);
    assert.equal(wheelPan(away, 100, 0, content, FRAME).view.x, 300);
  });
});

describe('bringing a step into view', () => {
  it('leaves alone what is already inside', () => {
    assert.deepEqual(nudge({ x: 100, y: 100, w: 150, h: 40 }, FRAME), { x: 0, y: 0 });
    const v = { x: 10, y: 10, k: 1 };
    assert.equal(reveal(v, { x: 100, y: 100, w: 150, h: 40 }, FRAME), v);
  });

  it('moves the least it takes, with room to spare', () => {
    assert.deepEqual(nudge({ x: 900, y: 100, w: 150, h: 40 }, FRAME, 24), { x: -74, y: 0 });
    assert.deepEqual(nudge({ x: -30, y: 590, w: 150, h: 40 }, FRAME, 24), { x: 54, y: -54 });
  });

  it('works in the drawing’s own measures at any zoom', () => {
    // A step at 700..850 of the drawing, at 150%, in a frame that became 700 wide.
    const v = reveal({ x: 0, y: 0, k: 1.5 }, { x: 700, y: 100, w: 150, h: 40 }, { w: 700, h: 600 }, 24);
    assert.equal(v.x + 850 * 1.5, 700 - 24, 'its right edge is inside');
    assert.equal(v.y, 0);
  });

  it('shows the start of something larger than the frame', () => {
    assert.deepEqual(nudge({ x: 300, y: 0, w: 2000, h: 40 }, FRAME, 24), { x: -276, y: 24 });
  });
});

describe('the dotted grid', () => {
  it('moves and grows with the drawing', () => {
    assert.deepEqual(gridOf({ x: 0, y: 0, k: 1 }), { size: 22, x: 0, y: 0 });
    assert.deepEqual(gridOf({ x: 30, y: -5, k: 1 }), { size: 22, x: 8, y: 17 });
    assert.equal(gridOf({ x: 0, y: 0, k: 2 }).size, 44);
  });

  it('thins out instead of crowding when zoomed far out', () => {
    assert.equal(gridOf({ x: 0, y: 0, k: 0.4 }).size, 17.6);
    assert.ok(gridOf({ x: 0, y: 0, k: 0.5 }).size >= 11);
  });
});
