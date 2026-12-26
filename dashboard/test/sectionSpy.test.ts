import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { activeSection, inlineCode } from '../lib/sectionSpy.ts';
import { sectionOfHash } from '../lib/sectionSpy.ts';

describe('active settings section', () => {
  const tops = [{ id: 'a', top: -400 }, { id: 'b', top: -20 }, { id: 'c', top: 300 }, { id: 'd', top: 900 }];
  it('picks the last section whose top has passed the line', () => {
    assert.equal(activeSection(tops, { line: 120, atBottom: false }), 'b');
  });
  it('picks the first section before any has passed the line', () => {
    assert.equal(activeSection([{ id: 'a', top: 200 }, { id: 'b', top: 700 }], { line: 120, atBottom: false }), 'a');
  });
  it('picks the last section once the page is scrolled to the bottom', () => {
    assert.equal(activeSection(tops, { line: 120, atBottom: true }), 'd');
  });
  it('gives null for no sections', () => {
    assert.equal(activeSection([], { line: 120, atBottom: false }), null);
  });
});

describe('inline code', () => {
  it('splits backtick spans out of text', () => {
    assert.deepEqual(inlineCode('Run `claude setup-token` in a terminal.'), [
      { code: false, text: 'Run ' },
      { code: true, text: 'claude setup-token' },
      { code: false, text: ' in a terminal.' },
    ]);
  });
  it('leaves text without backticks, or with an unpaired one, as it is', () => {
    assert.deepEqual(inlineCode('plain'), [{ code: false, text: 'plain' }]);
    assert.deepEqual(inlineCode('a `b'), [{ code: false, text: 'a `b' }]);
  });
});

describe('sectionOfHash', () => {
  const computer = ['github', 'agents', 'engine', 'projects'];
  it('finds the section a link names', () => {
    assert.equal(sectionOfHash('engine', computer), 'engine');
    assert.equal(sectionOfHash('', computer), null);
    assert.equal(sectionOfHash('nothing', computer), null);
  });
  it('sends a link from before the regrouping to the section that holds it now', () => {
    assert.equal(sectionOfHash('queue', computer), 'engine');
    assert.equal(sectionOfHash('workers', computer), 'engine');
    assert.equal(sectionOfHash('you', computer), 'agents');
    assert.equal(sectionOfHash('credentials', computer), 'agents');
    assert.equal(sectionOfHash('stop', computer), 'projects');
    assert.equal(sectionOfHash('danger', ['general', 'gate', 'after']), 'gate');
    assert.equal(sectionOfHash('workflow', ['general', 'gate']), 'general');
    // Not on this page: nothing to mark.
    assert.equal(sectionOfHash('queue', ['general', 'gate']), null);
  });
});
