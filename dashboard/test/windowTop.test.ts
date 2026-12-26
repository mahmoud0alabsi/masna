import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { LIGHTS, LIGHTS_END, NO_TOP, readWindowTop, TOP_ATTR, TOP_ROW, topLayout, topMode, windowCalls } from '../lib/windowTop.ts';

describe('the window\'s top in the desktop app', () => {
  const calls = { windowTop: async () => ({}), onWindowTop: () => () => {}, goBack: () => {}, goForward: () => {} };

  it('looks as it does in a browser wherever the system draws the title bar', () => {
    assert.deepEqual(topLayout(null, false), { controls: 'logo', arrows: false, gap: null });
    assert.deepEqual(topLayout(null, true), { controls: 'strip', arrows: false, gap: null });
    assert.deepEqual(NO_TOP, { top: null, back: false, forward: false });
  });

  it('gives the Mac\'s buttons the left of a row above the logo, and the controls its right', () => {
    assert.deepEqual(topLayout('inset', false), { controls: 'row', arrows: true, gap: 'sidebar' });
  });

  it('moves the controls to the header beside a folded sidebar, which is narrower than the buttons', () => {
    assert.deepEqual(topLayout('inset', true), { controls: 'header', arrows: true, gap: 'header' });
    assert.ok(LIGHTS_END > 56, 'the folded sidebar is 56 wide');
  });

  it('leaves no room in full screen, where macOS hides the buttons, and keeps Back and Forward', () => {
    assert.deepEqual(topLayout('full', false), { controls: 'logo', arrows: true, gap: null });
    assert.deepEqual(topLayout('full', true), { controls: 'header', arrows: true, gap: null });
  });

  it('knows where the buttons end, from their size and place', () => {
    assert.equal(LIGHTS_END, 68);
    assert.equal(LIGHTS.x + 3 * LIGHTS.size + 2 * LIGHTS.gap, LIGHTS_END);
    assert.deepEqual(TOP_ROW, { top: 13, height: 26 });
  });

  it('reads the mark the app puts on the page, and nothing else as one', () => {
    assert.equal(topMode('inset'), 'inset');
    assert.equal(topMode('full'), 'full');
    for (const other of [null, undefined, '', 'yes', 'INSET', true, 1]) assert.equal(topMode(other), null);
  });

  it('reads what the app says about its window, and nothing from a refusal', () => {
    assert.deepEqual(readWindowTop({ top: 'inset', back: true, forward: false, more: 1 }), { top: 'inset', back: true, forward: false });
    assert.deepEqual(readWindowTop({ top: null, back: false, forward: false }), NO_TOP);
    for (const bad of [null, undefined, 'inset', {}, { top: 'inset' }, { top: 'inset', back: 1, forward: false }, { top: 'wide', back: true, forward: true }, { back: true, forward: true }]) assert.equal(readWindowTop(bad), null);
  });

  it('finds the app\'s calls only where the page runs inside an app that has all four', () => {
    assert.equal(windowCalls({ masnaDesktop: calls }), calls);
    for (const browser of [{}, null, undefined, { masnaDesktop: null }, { masnaDesktop: 'yes' }, { masnaDesktop: { ...calls, goBack: undefined } }, { masnaDesktop: { switches: async () => ({}) } }]) assert.equal(windowCalls(browser), null);
  });

  it('has styles for the mark, and moves the window only by the parts marked for it', () => {
    const css = fs.readFileSync(path.join(import.meta.dirname, '..', 'app', 'globals.css'), 'utf8');
    assert.ok(css.includes(`@custom-variant mactop (html[${TOP_ATTR}] &);`));
    assert.ok(css.includes(`@custom-variant lights (html[${TOP_ATTR}='inset'] &);`));
    assert.ok(css.includes(`html[${TOP_ATTR}] .win-drag {\n  -webkit-app-region: drag;`));
    assert.equal(css.match(/app-region: drag/g)?.length, 1);
  });
});
