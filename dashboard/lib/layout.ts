// Where each box sits on the orchestration canvas. Pure, so a busy factory can be tested
// without a browser: one box per piece of work, urgent work first, never a wall of boxes.

import type { CanvasEdge, CanvasItem, OrchestrationView, Signal, Stage, StripCounts } from '@api/types.ts';

export const STAGES = ['tasks', 'building', 'gate', 'after_merge'] as const satisfies readonly Stage[];
export const STAGE_TITLES: Record<Stage, string> = { tasks: 'Tasks', building: 'Building', gate: 'Gate', after_merge: 'After merge' };
export const LAYOUT = { colWidth: 260, colGap: 80, rowHeight: 84, rowGap: 16, cap: 12 };

export type Box = { id: string; x: number; y: number; item: CanvasItem; fromTask?: number };
export type More = { id: string; stage: Stage; count: number; x: number; y: number; href: string };

const URGENCY: Record<Signal, number> = { broke_main: 0, needs_person: 1, running: 2, idle: 3, done: 4 };

function moreHref(project: string, stage: Stage): string {
  const p = `/p/${encodeURIComponent(project)}`;
  if (stage === 'gate') return `${p}/prs?filter=needs_you`; // the gate's overflow is mostly PRs waiting on a person
  if (stage === 'after_merge') return `${p}/settings`;
  return `${p}/tasks`;
}

export function layoutCanvas(v: Pick<OrchestrationView, 'project' | 'items' | 'edges'>): {
  columns: Record<Stage, (Box | More)[]>;
  boxes: Box[];
  more: More[];
  edges: CanvasEdge[];
} {
  // 1. Fold: a task whose PR is on the canvas is that PR's box.
  const present = new Set(v.items.map((i) => i.id));
  const foldedInto = new Map<string, string>();
  for (const e of v.edges) {
    if (e.from.startsWith('task:') && e.to.startsWith('pr:') && present.has(e.from) && present.has(e.to)) foldedInto.set(e.from, e.to);
  }
  const fromTask = new Map<string, number>();
  for (const [task, pr] of foldedInto) fromTask.set(pr, Number(task.slice(5)));

  const columns = { tasks: [], building: [], gate: [], after_merge: [] } as Record<Stage, (Box | More)[]>;
  const boxes: Box[] = [];
  const more: More[] = [];
  const step = LAYOUT.rowHeight + LAYOUT.rowGap;

  STAGES.forEach((stage, si) => {
    // 2. Sort: urgency, then newest first.
    const list = v.items
      .filter((i) => i.stage === stage && !foldedInto.has(i.id))
      .sort((a, b) => URGENCY[a.signal] - URGENCY[b.signal] || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    // 3. Cap: the least urgent collapse into one "+N more" box. Work that broke main or
    //    needs a person always shows, even past the cap.
    const overflow = list.length > LAYOUT.cap;
    const urgent = list.filter((i) => i.signal === 'broke_main' || i.signal === 'needs_person').length;
    const shown = overflow ? list.slice(0, Math.max(LAYOUT.cap - 1, urgent)) : list;
    const x = si * (LAYOUT.colWidth + LAYOUT.colGap);
    shown.forEach((item, row) => {
      const ft = fromTask.get(item.id);
      const b: Box = { id: item.id, x, y: row * step, item, ...(ft !== undefined ? { fromTask: ft } : {}) };
      columns[stage].push(b);
      boxes.push(b);
    });
    if (shown.length < list.length) {
      const m: More = { id: `more:${stage}`, stage, count: list.length - shown.length, x, y: shown.length * step, href: moreHref(v.project, stage) };
      columns[stage].push(m);
      more.push(m);
    }
  });

  // 5. Edges: re-point folded tasks at their PR; keep only edges between two shown boxes.
  const shownIds = new Set(boxes.map((b) => b.id));
  const seen = new Set<string>();
  const edges: CanvasEdge[] = [];
  for (const e of v.edges) {
    const from = foldedInto.get(e.from) ?? e.from;
    const to = foldedInto.get(e.to) ?? e.to;
    const key = `${from}>${to}`;
    if (from === to || !shownIds.has(from) || !shownIds.has(to) || seen.has(key)) continue;
    seen.add(key);
    edges.push({ from, to });
  }
  return { columns, boxes, more, edges };
}

export type StripKey = keyof StripCounts;

export function matchesStrip(item: CanvasItem, k: StripKey): boolean {
  switch (k) {
    case 'planned':
      return item.stage === 'tasks';
    case 'building':
      return item.stage === 'building';
    case 'atGate':
      return item.stage === 'gate' && item.signal !== 'done';
    case 'needsYou':
      return item.signal === 'needs_person';
    case 'brokeMain':
      return item.signal === 'broke_main';
    case 'merged7d':
      return item.stage === 'gate' && item.signal === 'done';
  }
}
