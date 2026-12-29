import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { catchingUp, HOLD_MS, paneLoads, paneSlow, paneView, SAY_MS, SLOW_MS } from '../lib/taskPane.ts';

describe('the task pane while another task loads', () => {
  const p = { loaded: false, failed: false, previous: true, waitedMs: 0 };

  it('shows the task as soon as it is read, whatever was there', () => {
    assert.equal(paneView({ ...p, loaded: true }), 'task');
    assert.equal(paneView({ ...p, loaded: true, failed: true, waitedMs: 5000 }), 'task', 'a failed refresh keeps the task');
  });

  it('keeps the task that was open, then dims it, and never gives it up for a placeholder', () => {
    assert.equal(paneView(p), 'held');
    assert.equal(paneView({ ...p, waitedMs: HOLD_MS - 1 }), 'held');
    assert.equal(paneView({ ...p, waitedMs: HOLD_MS }), 'dimmed');
    assert.equal(paneView({ ...p, waitedMs: 1000 }), 'dimmed');
    assert.equal(paneView({ ...p, waitedMs: SLOW_MS }), 'dimmed');
    assert.equal(paneView({ ...p, waitedMs: 10 * 60_000 }), 'dimmed', 'however long it takes');
  });

  it('stays empty when nothing was open before', () => {
    assert.equal(paneView({ ...p, previous: false }), 'empty');
    assert.equal(paneView({ ...p, previous: false, waitedMs: SLOW_MS }), 'empty');
  });

  it('says so when the task cannot be read, instead of leaving the old one up', () => {
    assert.equal(paneView({ ...p, failed: true }), 'error');
    assert.equal(paneView({ ...p, failed: true, previous: false }), 'error');
  });

  it('shows the loading line with the dim, in the empty pane after a beat, and over a kept task once its fresh answer is slow', () => {
    assert.equal(paneLoads({ view: 'held', refreshing: false, waitedMs: 0 }), false);
    assert.equal(paneLoads({ view: 'dimmed', refreshing: false, waitedMs: HOLD_MS }), true);
    assert.equal(paneLoads({ view: 'empty', refreshing: false, waitedMs: 0 }), false, 'a fast first load never flashes it');
    assert.equal(paneLoads({ view: 'empty', refreshing: false, waitedMs: HOLD_MS }), true);
    assert.equal(paneLoads({ view: 'task', refreshing: false, waitedMs: SLOW_MS }), false);
    assert.equal(paneLoads({ view: 'task', refreshing: true, waitedMs: 0 }), false, 'a fast refresh never flashes it');
    assert.equal(paneLoads({ view: 'task', refreshing: true, waitedMs: HOLD_MS }), true);
    assert.equal(paneLoads({ view: 'error', refreshing: false, waitedMs: HOLD_MS }), false);
  });

  it('says it is still loading only after a long wait, and only while it waits', () => {
    assert.equal(paneSlow({ view: 'dimmed', waitedMs: HOLD_MS }), false);
    assert.equal(paneSlow({ view: 'dimmed', waitedMs: SLOW_MS - 1 }), false);
    assert.equal(paneSlow({ view: 'dimmed', waitedMs: SLOW_MS }), true);
    assert.equal(paneSlow({ view: 'empty', waitedMs: SLOW_MS }), true);
    assert.equal(paneSlow({ view: 'task', waitedMs: SLOW_MS }), false, 'a slow refresh of the task on screen stays quiet');
    assert.equal(paneSlow({ view: 'error', waitedMs: SLOW_MS }), false);
    assert.equal(paneSlow({ view: 'held', waitedMs: 0 }), false);
  });
});

describe('catchingUp', () => {
  it('says nothing for a short wait or with nothing new', () => {
    assert.equal(catchingUp('task.planned', SAY_MS - 1), null);
    assert.equal(catchingUp(null, 60_000), null);
  });

  it('names the plan when that is what is on its way', () => {
    assert.equal(catchingUp('task.planned', SAY_MS), 'Plan ready. Opening it…');
    assert.equal(catchingUp('task.approved', SAY_MS), 'Updating this task…');
  });
});
