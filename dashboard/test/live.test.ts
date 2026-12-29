import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { affects, LiveHub, movesTask, type SourceLike } from '../lib/live.ts';

class FakeSource implements SourceLike {
  handlers: Record<string, ((e: { data?: string }) => void)[]> = {};
  closed = false;
  readyState = 1;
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
  it('movesTask is true for a task event only, not the steady news', () => {
    assert.equal(movesTask({ type: 'task.planned', project: 'web', task: 1 }), true);
    for (const type of ['runs', 'jobs', 'github', 'gate.decision']) assert.equal(movesTask({ type, project: null }), false);
    assert.equal(movesTask('reconnected'), false);
  });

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
    assert.equal(affects({ type: 'setup', project: null }, { project: 'web' }), false);
    assert.equal(affects({ type: 'setup', project: null }, { setup: true }), true);
    assert.equal(affects({ type: 'github', project: 'web' }, { setup: true }), false);
    assert.equal(affects({ type: 'github', project: 'web' }, { project: 'web' }), true);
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

  it('LiveHub reopens a stream the server closed for good (502, 401), with backoff, then refetches', () => {
    const made: FakeSource[] = [];
    const timers: { ms: number; fn: () => void }[] = [];
    const hub = new LiveHub(
      () => {
        const s = new FakeSource();
        made.push(s);
        return s;
      },
      (fn, ms) => timers.push({ fn, ms }),
    );
    const got: unknown[] = [];
    hub.subscribe((e) => got.push(e));
    hub.start('/api/events');
    made[0].fire('open');
    made[0].readyState = 2; // a non-200 answer: EventSource gives up
    made[0].fire('error');
    assert.equal(made[0].closed, true);
    assert.deepEqual(timers.map((t) => t.ms), [3000]);
    // Views refetch at once: after a 401 that is what sends the person to sign in.
    assert.deepEqual(got, ['reconnected']);
    timers[0].fn();
    assert.equal(made.length, 2);
    made[1].readyState = 2;
    made[1].fire('error');
    assert.deepEqual(timers.map((t) => t.ms), [3000, 6000]);
    timers[1].fn();
    made[2].fire('open');
    assert.deepEqual(got, ['reconnected', 'reconnected']); // once when it died, once when it came back
    hub.stop();
    assert.equal(made[2].closed, true);
  });
});
