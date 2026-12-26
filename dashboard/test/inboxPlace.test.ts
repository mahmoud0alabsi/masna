import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BACK_MS, placeToRestore, writePlace } from '../lib/inboxPlace.ts';

describe('coming back to the Inbox list', () => {
  const saved = writePlace('nest-egg', 412.6, 0);

  it('lands where the list was when a row was opened', () => {
    assert.deepEqual(placeToRestore(saved, 'nest-egg', 1_000, 1_400), { project: 'nest-egg', window: 413, panel: 0 });
    assert.deepEqual(placeToRestore(writePlace('nest-egg', 0, 220), 'nest-egg', 1_000, 1_400), { project: 'nest-egg', window: 0, panel: 220 }, 'a tablet scrolls the panel');
  });

  it('only after Back, and only for the same project', () => {
    assert.equal(placeToRestore(saved, 'nest-egg', null, 1_400), null, 'opened afresh from the menu');
    assert.equal(placeToRestore(saved, 'nest-egg', 1_000, 1_000 + BACK_MS + 1), null, 'Back was long ago');
    assert.equal(placeToRestore(saved, 'other', 1_000, 1_400), null);
  });

  it('ignores what it cannot read and a list that was at its top', () => {
    assert.equal(placeToRestore(null, 'nest-egg', 1_000, 1_400), null);
    assert.equal(placeToRestore('{', 'nest-egg', 1_000, 1_400), null);
    assert.equal(placeToRestore('null', 'nest-egg', 1_000, 1_400), null);
    assert.equal(placeToRestore(writePlace('nest-egg', 0, 0), 'nest-egg', 1_000, 1_400), null);
    assert.equal(placeToRestore(JSON.stringify({ project: 'nest-egg', window: 'far', panel: -4 }), 'nest-egg', 1_000, 1_400), null);
  });
});
