import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RunEvent } from '@api/types.ts';
import { feedClock, feedLines, todoProgress } from '../lib/nowFeed.ts';
import { shownSteps } from '../lib/plan.ts';
import { foldRun } from '../lib/watch.ts';

const start = '2026-01-01T10:00:00.000Z';
const at = (sec: number) => new Date(Date.parse(start) + sec * 1000).toISOString();
const ev = (sec: number, body: object) => ({ at: at(sec), ...body }) as RunEvent;
const tool = (sec: number, id: string, t: string, target: string, o: object = {}) => ev(sec, { type: 'tool', id, tool: t, name: t, target, ...o });
const end = (sec: number, id: string) => ev(sec, { type: 'tool_end', id, ok: true });

describe('what the agent is doing now', () => {
  const run = foldRun([
    ev(1, { type: 'prompt', text: 'Build it' }),
    ev(5, { type: 'think', text: 'hm' }),
    tool(12, 'a', 'read', 'src/lib/summary.ts'), end(13, 'a'),
    ev(58, { type: 'say', text: 'I will reuse the monthly summary.\nSecond line.' }),
    tool(104, 'b', 'edit', 'src/lib/summary.ts', { added: 38, removed: 6 }), end(105, 'b'),
    tool(185, 'c', 'write', 'src/components/YearPanel.tsx', { added: 72 }), end(186, 'c'),
    tool(220, 'd', 'run', 'npm test\n--watch=false'),
  ]);

  it('lists what it read, changed, ran and said, with the time since the run started', () => {
    assert.deepEqual(feedLines(run, start), [
      { atMs: 12_000, kind: 'read', text: 'src/lib/summary.ts' },
      { atMs: 58_000, kind: 'note', text: 'I will reuse the monthly summary.' },
      { atMs: 104_000, kind: 'edit', text: 'src/lib/summary.ts', added: 38, removed: 6 },
      { atMs: 185_000, kind: 'edit', text: 'src/components/YearPanel.tsx', added: 72 },
      { atMs: 220_000, kind: 'run', text: 'npm test', current: true },
    ]);
  });

  it('keeps only the latest lines, and marks only the last one as going on', () => {
    assert.deepEqual(feedLines(run, start, 2).map((l) => l.kind), ['edit', 'run']);
    const open = foldRun([tool(1, 'a', 'run', 'sleep 9'), tool(2, 'b', 'read', 'x.ts'), end(3, 'b')]);
    assert.deepEqual(feedLines(open, start).map((l) => l.current), [undefined, undefined], 'a tool that never reported back is not "now" once another step follows');
    assert.deepEqual(feedLines(foldRun([]), start), []);
  });

  it('writes the time as a clock from the start of the run', () => {
    assert.equal(feedClock(12_000), '0:12');
    assert.equal(feedClock(220_000), '3:40');
    assert.equal(feedClock(3_725_000), '1:02:05');
    assert.equal(feedClock(-5), '0:00');
  });

  it('counts how far the agent is through its own list, and shows none when it keeps none', () => {
    const items = [{ text: 'a', status: 'done' }, { text: 'b', status: 'doing' }, { text: 'c', status: 'todo' }] as never;
    assert.equal(todoProgress(items)!.done, 1);
    assert.equal(todoProgress([]), null);
  });
});

describe('the steps of a built plan', () => {
  const step = (n: number, status = 'done') => ({ step: n, status });
  it('shows the first few and every step that is not plainly done', () => {
    const steps = Array.from({ length: 12 }, (_, i) => step(i + 1, i === 8 ? 'unverified' : 'done'));
    assert.deepEqual(shownSteps(steps).map((s) => s.step), [1, 2, 3, 4, 9]);
  });
  it('shows a short plan whole', () => {
    assert.equal(shownSteps(Array.from({ length: 6 }, (_, i) => step(i + 1))).length, 6);
  });
});
