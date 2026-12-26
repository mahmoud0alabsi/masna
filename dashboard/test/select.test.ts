import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fromMenuValue, groupOptions, optionLabel, toMenuValue, type SelectOption } from '../lib/select.ts';

describe('the select menu', () => {
  const o = (value: string, group?: string): SelectOption => ({ value, label: value.toUpperCase(), ...(group ? { group } : {}) });

  it('lists options in the order given, each group under one heading', () => {
    const groups = groupOptions([o(''), o('a', 'Claude'), o('b', 'Claude'), o('c', 'Codex'), o('other')]);
    assert.deepEqual(groups.map((g) => [g.label, g.options.map((x) => x.value)]), [
      [undefined, ['']],
      ['Claude', ['a', 'b']],
      ['Codex', ['c']],
      [undefined, ['other']],
    ]);
  });

  it('options with no group stay together, and a group named again joins its first run', () => {
    assert.deepEqual(groupOptions([o('a'), o('b')]).map((g) => g.options.length), [2]);
    const again = groupOptions([o('a', 'G'), o('x'), o('b', 'G')]);
    assert.deepEqual(again.map((g) => [g.label, g.options.map((x) => x.value)]), [
      ['G', ['a', 'b']],
      [undefined, ['x']],
    ]);
    assert.deepEqual(groupOptions([]), []);
  });

  it('the closed field shows the chosen option\'s label, or nothing for a value that is no option', () => {
    const options = [{ value: '', label: 'All projects' }, { value: 'web', label: 'web (acme/web)' }];
    assert.equal(optionLabel(options, 'web'), 'web (acme/web)');
    assert.equal(optionLabel(options, ''), 'All projects');
    assert.equal(optionLabel(options, 'gone'), null);
    assert.equal(optionLabel(options, null), null);
    assert.equal(optionLabel([], ''), null);
  });

  it('an empty value survives the trip through the menu, and no other value is changed', () => {
    assert.notEqual(toMenuValue(''), '');
    assert.equal(fromMenuValue(toMenuValue('')), '');
    for (const v of ['web', '0', ' ', '__other', 'provider/model']) {
      assert.equal(toMenuValue(v), v);
      assert.equal(fromMenuValue(v), v);
    }
  });
});
