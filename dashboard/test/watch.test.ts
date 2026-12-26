import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RunEvent, RunFeed } from '@api/types.ts';
import { createFeedStore, doing, foldRun, panelControls } from '../lib/watch.ts';

const at = '2026-12-22T21:09:12Z';
const ev = <T extends object>(e: T) => ({ ...e, at }) as unknown as RunEvent;

describe('a run, folded for reading', () => {
  const events = [
    ev({ type: 'prompt', text: 'Build it' }),
    ev({ type: 'model', model: 'claude-x' }),
    ev({ type: 'think', text: 'Look first.' }),
    ev({ type: 'tool', id: '1', tool: 'edit', name: 'Edit', target: 'src/a.ts', added: 3, removed: 1, diff: '+x' }),
    ev({ type: 'tool_end', id: '1', ok: true }),
    ev({ type: 'tool', id: '2', tool: 'edit', name: 'Edit', target: 'src/a.ts', added: 2, removed: 0 }),
    ev({ type: 'tool_end', id: '2', ok: false, output: 'no match' }),
    ev({ type: 'todo', items: [{ text: 'A', status: 'done' }, { text: 'B', status: 'doing' }] }),
    ev({ type: 'tool', id: '3', tool: 'run', name: 'Bash', target: 'npm test' }),
  ];

  it('joins a tool with its end, keeps what is still running, and counts files', () => {
    const r = foldRun(events);
    assert.deepEqual(r.rows.map((x) => x.kind), ['prompt', 'think', 'tool', 'tool', 'tool']);
    assert.equal(r.model, 'claude-x');
    assert.deepEqual(r.rows.filter((x) => x.kind === 'tool').map((x) => x.state), ['ok', 'failed', 'running']);
    assert.equal(r.actions, 3);
    // A change that failed changed nothing.
    assert.deepEqual(r.files, [{ path: 'src/a.ts', added: 3, removed: 1 }]);
    assert.deepEqual(r.todo.map((t) => t.status), ['done', 'doing']);
  });

  it('says what the agent is doing now', () => {
    assert.equal(doing(foldRun(events)), 'Running npm test');
    assert.equal(doing(foldRun(events.slice(0, 1))), 'Starting');
    assert.equal(doing(foldRun(events.slice(0, 3))), 'Thinking');
    assert.equal(doing(foldRun(events.slice(0, 5))), 'Working');
    assert.equal(doing(foldRun([ev({ type: 'say', text: 'Both helpers are in.\nNext.' })])), 'Both helpers are in.');
    assert.equal(doing(foldRun([ev({ type: 'tool', id: 'r', tool: 'read', name: 'Read', target: 'src/b.ts' })])), 'Reading src/b.ts');
  });
});

describe('feed store', () => {
  const feed = (events: RunEvent[], next: number, endedAt: string | null): RunFeed => ({
    run: { id: 5, role: 'build', runner: 'claude-code', startedAt: at, endedAt, ok: true, summary: '', logPath: null },
    recorded: true, events, next, timeLimitMinutes: 30,
  });

  it('one poller for all who watch a run: it asks from where it stopped and stops when the run ends', async () => {
    const asked: string[] = [];
    const answers = [feed([ev({ type: 'say', text: 'a' })], 10, null), feed([], 10, null), feed([ev({ type: 'say', text: 'b' })], 20, at), feed([], 20, at)];
    const timers: (() => void)[] = [];
    const store = createFeedStore(async (url) => (asked.push(url), answers.shift()!), (fn) => (timers.push(fn), () => {}));
    let a = 0;
    let b = 0;
    const offA = store.watch(1, 5, () => a++);
    const offB = store.watch(1, 5, () => b++);
    const tick = async () => {
      await new Promise((r) => setImmediate(r));
      timers.shift()?.();
    };
    for (let i = 0; i < 6; i++) await tick();
    assert.deepEqual(asked, ['/api/tasks/1/runs/5/events?after=0', '/api/tasks/1/runs/5/events?after=10', '/api/tasks/1/runs/5/events?after=10', '/api/tasks/1/runs/5/events?after=20']);
    assert.equal(store.get(1, 5).events.length, 2);
    assert.ok(a > 0 && b > 0);
    assert.equal(timers.length, 0);
    offA();
    offB();
  });

  it('a failed read is shown and tried again; leaving stops the polling', async () => {
    let calls = 0;
    const timers: (() => void)[] = [];
    let cancelled = 0;
    const store = createFeedStore(async () => { if (!calls++) throw new Error('down'); return feed([], 0, null); }, (fn) => (timers.push(fn), () => void cancelled++));
    const off = store.watch(1, 5, () => {});
    await new Promise((r) => setImmediate(r));
    assert.equal(store.get(1, 5).error, 'down');
    timers.shift()!();
    await new Promise((r) => setImmediate(r));
    assert.equal(store.get(1, 5).error, null);
    off();
    assert.equal(cancelled, 1);
  });
});

describe('the controls of an agent run panel', () => {
  it('has a back that leaves the run for the tab it came from, in either size', () => {
    for (const full of [false, true]) {
      const { back } = panelControls(full, 'Timeline');
      assert.equal(back.text, 'Timeline');
      assert.match(back.label, /Back to Timeline/);
      assert.match(back.label, /close/);
    }
    assert.equal(panelControls(false, 'Now').back.text, 'Now', 'a run opened from another tab goes back to that tab');
  });

  it('has one control for the size, which never closes: expand beside the task, collapse over it', () => {
    const side = panelControls(false, 'Timeline').size;
    const full = panelControls(true, 'Timeline').size;
    assert.deepEqual([side.text, side.to], ['Expand', 'full']);
    assert.deepEqual([full.text, full.to], ['Collapse', 'side']);
    assert.match(full.label, /side panel/);
    assert.notEqual(side.label, full.label);
    assert.doesNotMatch(`${side.label} ${full.label}`, /close/i);
  });
});
