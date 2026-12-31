import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cardNote, cardTitle, codeParts, releaseLine } from '../lib/releases.ts';

const r = (version: string, title = 'Faster pages') => ({ version, date: '2026-12-29', title, sections: [] });

describe("what's new", () => {
  it('heads the card with the newest release, and counts the rest', () => {
    assert.equal(cardTitle([r('0.8.0', 'Several tasks at once'), r('0.7.2')]), 'Several tasks at once');
    assert.equal(cardNote([r('0.8.0'), r('0.7.2')]), '2 releases to catch up on');
    assert.equal(cardNote([r('0.8.0')]), 'New in Masna 0.8.0');
  });
  it('writes a release with its date', () => assert.equal(releaseLine(r('0.8.0')), 'Masna 0.8.0 · 29 December 2026'));
  it('marks code', () => assert.deepEqual(codeParts('Run `masna` now'), [{ code: false, text: 'Run ' }, { code: true, text: 'masna' }, { code: false, text: ' now' }]));
});
