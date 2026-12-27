import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { changedLines, diffLines, hunks } from '../lib/rulesPage.ts';

describe('the change a save shows', () => {
  const before = 'a\nb\nc\nd\ne\nf\ng\n';

  it('pairs a rewritten line and numbers both sides', () => {
    const d = diffLines(before, before.replace('d\n', 'D\n'));
    assert.deepEqual(d.filter((l) => l.kind !== ' '), [{ kind: '-', text: 'd', line: 4 }, { kind: '+', text: 'D', line: 4 }]);
    assert.deepEqual(hunks(d, 1).map((l) => l && l.text), ['c', 'd', 'D', 'e']);
  });

  it('marks a gap between two changes, and a new file is all added', () => {
    assert.deepEqual(hunks(diffLines(before, before.replace('a\n', 'A\n').replace('g\n', 'G\n')), 1).map((l) => l && l.text), ['a', 'A', 'b', null, 'f', 'g', 'G']);
    assert.deepEqual([...changedLines('', 'x\ny\n')], [1, 2]);
    assert.deepEqual([...changedLines(before, before)], []);
  });
});
