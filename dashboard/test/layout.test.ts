import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CanvasItem } from '@api/types.ts';
import { LAYOUT, layoutCanvas, matchesStrip, type Box, type More } from '../lib/layout.ts';

const t0 = Date.parse('2026-12-12T10:00:00Z');
let n = 0;
const item = (p: Partial<CanvasItem> & Pick<CanvasItem, 'id' | 'stage' | 'signal'>, ageMin = n++): CanvasItem => ({
  kind: p.id.startsWith('task') ? 'task' : p.id.startsWith('watch') ? 'watch' : 'pr',
  title: p.id,
  subtitle: '',
  updatedAt: new Date(t0 - ageMin * 60_000).toISOString(),
  ...p,
});
const isMore = (b: Box | More): b is More => 'count' in b;

describe('canvas layout', () => {
  it('places items in stage columns in urgency order', () => {
    const items = [item({ id: 'pr:1', stage: 'gate', signal: 'done' }, 1), item({ id: 'pr:2', stage: 'gate', signal: 'idle' }, 2), item({ id: 'pr:3', stage: 'gate', signal: 'needs_person' }, 3)];
    const l = layoutCanvas({ project: 'web', items, edges: [] });
    assert.deepEqual(l.columns.gate.map((b) => b.id), ['pr:3', 'pr:2', 'pr:1']);
    assert.equal(l.columns.gate[0].x, 2 * (LAYOUT.colWidth + LAYOUT.colGap));
    assert.deepEqual(l.columns.gate.map((b) => b.y), [0, 100, 200]);
    assert.deepEqual(l.columns.tasks, []);
  });

  it('caps a column at 12 including the +N more box and never hides urgent items', () => {
    const items = [
      item({ id: 'pr:100', stage: 'gate', signal: 'needs_person' }, 500),
      item({ id: 'pr:101', stage: 'gate', signal: 'needs_person' }, 501),
      ...Array.from({ length: 18 }, (_, i) => item({ id: `pr:${i + 1}`, stage: 'gate', signal: 'idle' }, i)),
    ];
    const col = layoutCanvas({ project: 'web', items, edges: [] }).columns.gate;
    assert.equal(col.length, 12);
    const more = col[11];
    assert.ok(isMore(more));
    assert.equal(more.count, 9);
    assert.equal(more.href, '/p/web/prs?filter=needs_you');
    assert.deepEqual(col.slice(0, 2).map((b) => b.id), ['pr:100', 'pr:101']);
    assert.equal(col.filter((b) => !isMore(b)).length, 11);
  });

  it('shows every urgent box even when a column has more than 11 of them', () => {
    const items = [
      ...Array.from({ length: 13 }, (_, i) => item({ id: `pr:${i + 1}`, stage: 'gate', signal: i === 0 ? 'broke_main' : 'needs_person' }, i)),
      ...Array.from({ length: 4 }, (_, i) => item({ id: `pr:${i + 50}`, stage: 'gate', signal: 'idle' }, i)),
    ];
    const col = layoutCanvas({ project: 'web', items, edges: [] }).columns.gate;
    const boxes = col.filter((b): b is Box => !isMore(b));
    assert.equal(boxes.length, 13);
    assert.ok(boxes.every((b) => b.item.signal !== 'idle'));
    const more = col.at(-1);
    assert.ok(more && isMore(more));
    assert.equal(more.count, 4);
  });

  it('folds a task into its PR box', () => {
    const items = [item({ id: 'task:5', stage: 'gate', signal: 'idle', task: 5 }), item({ id: 'pr:41', stage: 'gate', signal: 'needs_person', pr: 41 })];
    const l = layoutCanvas({ project: 'web', items, edges: [{ from: 'task:5', to: 'pr:41' }] });
    assert.deepEqual(l.boxes.map((b) => b.id), ['pr:41']);
    assert.equal(l.boxes[0].fromTask, 5);
    assert.deepEqual(l.edges, []);
  });

  it('drops edges to hidden boxes and keeps edges between shown ones', () => {
    const items = [
      ...Array.from({ length: 13 }, (_, i) => item({ id: `pr:${i + 1}`, stage: 'gate', signal: 'idle' }, i)),
      item({ id: 'watch:13', stage: 'after_merge', signal: 'running', pr: 13 }),
      item({ id: 'watch:1', stage: 'after_merge', signal: 'running', pr: 1 }),
    ];
    const l = layoutCanvas({ project: 'web', items, edges: [{ from: 'pr:13', to: 'watch:13' }, { from: 'pr:1', to: 'watch:1' }] });
    assert.ok(!l.boxes.some((b) => b.id === 'pr:13'));
    assert.deepEqual(l.edges, [{ from: 'pr:1', to: 'watch:1' }]);
    assert.equal(l.more.length, 1);
  });

  it('re-points an edge into a folded task at its PR', () => {
    const items = [item({ id: 'task:5', stage: 'building', signal: 'running', task: 5 }), item({ id: 'pr:41', stage: 'gate', signal: 'idle', pr: 41 }), item({ id: 'task:4', stage: 'tasks', signal: 'idle', task: 4 })];
    const l = layoutCanvas({ project: 'web', items, edges: [{ from: 'task:5', to: 'pr:41' }, { from: 'task:4', to: 'task:5' }] });
    assert.deepEqual(l.edges, [{ from: 'task:4', to: 'pr:41' }]);
  });

  it('matchesStrip maps each strip key', () => {
    const gateOpen = item({ id: 'pr:1', stage: 'gate', signal: 'idle' });
    const merged = item({ id: 'pr:2', stage: 'gate', signal: 'done' });
    assert.equal(matchesStrip(item({ id: 'task:1', stage: 'tasks', signal: 'idle' }), 'planned'), true);
    assert.equal(matchesStrip(item({ id: 'task:2', stage: 'building', signal: 'running' }), 'building'), true);
    assert.equal(matchesStrip(gateOpen, 'atGate'), true);
    assert.equal(matchesStrip(merged, 'atGate'), false);
    assert.equal(matchesStrip(merged, 'merged7d'), true);
    assert.equal(matchesStrip(item({ id: 'pr:3', stage: 'gate', signal: 'needs_person' }), 'needsYou'), true);
    assert.equal(matchesStrip(item({ id: 'watch:3', stage: 'after_merge', signal: 'broke_main' }), 'brokeMain'), true);
    assert.equal(matchesStrip(gateOpen, 'brokeMain'), false);
  });
});
