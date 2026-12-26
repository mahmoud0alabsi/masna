import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GIVE_UP_MS, HOLD_MS, paneLoads, paneView } from '../lib/taskPane.ts';

describe('the task pane while another task loads', () => {
  const p = { loaded: false, failed: false, previous: true, waitedMs: 0 };

  it('shows the task as soon as it is read, whatever was there', () => {
    assert.equal(paneView({ ...p, loaded: true }), 'task');
    assert.equal(paneView({ ...p, loaded: true, failed: true, waitedMs: 5000 }), 'task', 'a failed refresh keeps the task');
  });

  it('keeps the task that was open, then dims it, then gives up on it', () => {
    assert.equal(paneView(p), 'held');
    assert.equal(paneView({ ...p, waitedMs: HOLD_MS - 1 }), 'held');
    assert.equal(paneView({ ...p, waitedMs: HOLD_MS }), 'dimmed');
    assert.equal(paneView({ ...p, waitedMs: GIVE_UP_MS }), 'skeleton');
  });

  it('has only the placeholder to show when nothing was open before', () => {
    assert.equal(paneView({ ...p, previous: false }), 'skeleton');
  });

  it('says so when the task cannot be read, instead of leaving the old one up', () => {
    assert.equal(paneView({ ...p, failed: true }), 'error');
  });

  it('shows the loading line with the dim, and over a kept task once its fresh answer is slow', () => {
    assert.equal(paneLoads({ view: 'held', refreshing: false, waitedMs: 0 }), false);
    assert.equal(paneLoads({ view: 'dimmed', refreshing: false, waitedMs: HOLD_MS }), true);
    assert.equal(paneLoads({ view: 'skeleton', refreshing: false, waitedMs: GIVE_UP_MS }), false, 'the placeholder says it itself');
    assert.equal(paneLoads({ view: 'task', refreshing: false, waitedMs: GIVE_UP_MS }), false);
    assert.equal(paneLoads({ view: 'task', refreshing: true, waitedMs: 0 }), false, 'a fast refresh never flashes it');
    assert.equal(paneLoads({ view: 'task', refreshing: true, waitedMs: HOLD_MS }), true);
    assert.equal(paneLoads({ view: 'error', refreshing: false, waitedMs: HOLD_MS }), false);
  });
});
