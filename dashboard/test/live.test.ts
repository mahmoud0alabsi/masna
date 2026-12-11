import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { affects, LiveHub, type SourceLike } from '../lib/live.ts';

class FakeSource implements SourceLike {
  handlers: Record<string, ((e: { data?: string }) => void)[]> = {};
  closed = false;
  addEventListener(type: string, fn: (e: { data?: string }) => void) {
    (this.handlers[type] ??= []).push(fn);
  }
  close() {
    this.closed = true;
  }
  fire(type: string, data?: string) {
    for (const fn of this.handlers[type] ?? []) fn({ data });
  }
}

describe('live events', () => {
  it('affects matches project, pr, task and the runs/jobs kinds', () => {
    assert.equal(affects({ type: 'enforce.kill_on', project: null }, { project: 'web' }), true);
    assert.equal(affects({ type: 'gate.decision', project: 'api', pr: 3 }, { project: 'web' }), false);
    assert.equal(affects({ type: 'gate.decision', project: 'web', pr: 3 }, { project: 'web', pr: 4 }), false);
    assert.equal(affects({ type: 'gate.decision', project: 'web', pr: 4 }, { project: 'web', pr: 4 }), true);
    assert.equal(affects({ type: 'enforce.tier_on', project: 'web' }, { project: 'web', pr: 4 }), true);
    assert.equal(affects({ type: 'task.planned', project: 'web', task: 2 }, { task: 3 }), false);
    assert.equal(affects({ type: 'runs', project: null }, { project: 'web' }), false);
    assert.equal(affects({ type: 'runs', project: null }, { project: 'web', runs: true }), true);
    assert.equal(affects({ type: 'jobs', project: null }, { jobs: true }), true);
    assert.equal(affects({ type: 'jobs', project: null }, { runs: true }), false);
  });

  it('LiveHub delivers change events and emits reconnected after error then open', () => {
    const src = new FakeSource();
    const hub = new LiveHub(() => src);
    const got: unknown[] = [];
    const off = hub.subscribe((e) => got.push(e));
    hub.start('/api/events');
    src.fire('open');
    src.fire('change', JSON.stringify({ type: 'x.y', project: 'web' }));
    src.fire('change', '{bad');
    src.fire('error');
    src.fire('open');
    assert.deepEqual(got, [{ type: 'x.y', project: 'web' }, 'reconnected']);
    off();
    src.fire('change', JSON.stringify({ type: 'x.z', project: 'web' }));
    assert.equal(got.length, 2);
    hub.stop();
    assert.equal(src.closed, true);
  });
});
