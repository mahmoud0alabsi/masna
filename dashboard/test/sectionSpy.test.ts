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
  const all = ['computer', 'agents', 'github', 'queue', 'projects', 'stop'];
  const project = ['overview', 'general', 'tasks', 'build', 'gate', 'merge', 'github', 'danger'];
  it('finds the section a link names', () => {
    assert.equal(sectionOfHash('queue', all), 'queue');
    assert.equal(sectionOfHash('stop', all), 'stop');
    assert.equal(sectionOfHash('gate', project), 'gate');
    assert.equal(sectionOfHash('danger', project), 'danger');
    assert.equal(sectionOfHash('', all), null);
    assert.equal(sectionOfHash('nothing', all), null);
  });
  it('sends a link from before the regrouping to the section that holds it now', () => {
    assert.equal(sectionOfHash('engine', all), 'queue');
    assert.equal(sectionOfHash('workers', all), 'queue');
    assert.equal(sectionOfHash('you', all), 'computer');
    assert.equal(sectionOfHash('credentials', all), 'agents');
    assert.equal(sectionOfHash('workflow', project), 'tasks');
    assert.equal(sectionOfHash('linear', project), 'tasks');
    assert.equal(sectionOfHash('board', project), 'tasks');
    assert.equal(sectionOfHash('after', project), 'merge');
    // Not on this page: nothing to mark.
    assert.equal(sectionOfHash('queue', project), null);
  });
});
