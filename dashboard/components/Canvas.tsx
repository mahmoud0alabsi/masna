'use client';

import '@xyflow/react/dist/style.css';
import { Handle, Position, ReactFlow, type Edge, type ReactFlowInstance, type Node, type NodeProps, type NodeTypes } from '@xyflow/react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { CanvasItem } from '@api/types.ts';
import { autoHeight, CANVAS_HEIGHT_KEY, clampHeight, startColumnX, storedHeight } from '../lib/canvasSize';
import { LAYOUT, STAGE_TITLES, STAGES, layoutCanvas, matchesStrip, type Box, type More, type StripKey } from '../lib/layout';
import { SIGNAL_BORDER, SignalBadge } from './SignalBadge';

type BoxData = { box: Box; dim: boolean; selected: boolean; onSelect(item: CanvasItem): void };
type MoreData = { more: More };
type TitleData = { title: string; count: number };

export function kindLabel(item: CanvasItem): string {
  if (item.kind === 'task') return `Task #${item.task ?? item.id.slice(5)}`;
  if (item.kind === 'watch') return `After merge #${item.pr ?? item.id.slice(6)}`;
  return `PR #${item.pr ?? item.id.slice(3)}`;
}

/** One box, shared by the canvas and the phone list. */
export function BoxCard({ item, fromTask, dim, selected, onSelect }: { item: CanvasItem; fromTask?: number; dim?: boolean; selected?: boolean; onSelect(item: CanvasItem): void }) {
  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      aria-pressed={selected}
      className={`flex h-full w-full flex-col gap-1 rounded-md border border-line border-l-[3px] ${SIGNAL_BORDER[item.signal]} bg-panel px-3 py-2 text-left transition-[opacity,background-color] hover:bg-raise ${dim ? 'opacity-35' : ''} ${selected ? 'ring-2 ring-teal' : ''}`}
    >
      <span className="flex items-center justify-between gap-2 text-[11px] text-dim">
        <span className="font-mono">{kindLabel(item)}</span>
        <SignalBadge signal={item.signal} />
      </span>
      <span className="line-clamp-1 text-sm font-medium text-ink">{item.title}</span>
      <span className="line-clamp-1 text-xs text-dim">
        {fromTask !== undefined ? `from task #${fromTask}${item.subtitle ? ' · ' : ''}` : ''}
        {item.subtitle}
      </span>
    </button>
  );
}

function BoxNode({ data }: NodeProps<Node<BoxData>>) {
  return (
    <div style={{ width: LAYOUT.colWidth, height: LAYOUT.rowHeight }}>
      <Handle type="target" position={Position.Left} className="!h-1.5 !w-1.5 !border-0 !bg-line" />
      <BoxCard item={data.box.item} fromTask={data.box.fromTask} dim={data.dim} selected={data.selected} onSelect={data.onSelect} />
      <Handle type="source" position={Position.Right} className="!h-1.5 !w-1.5 !border-0 !bg-line" />
    </div>
  );
}

function MoreNode({ data }: NodeProps<Node<MoreData>>) {
  return (
    <Link
      href={data.more.href}
      style={{ width: LAYOUT.colWidth, height: LAYOUT.rowHeight }}
      className="flex items-center justify-center rounded-md border border-dashed border-line text-sm text-dim hover:bg-raise hover:text-ink"
    >
      +{data.more.count} more
    </Link>
  );
}

function TitleNode({ data }: NodeProps<Node<TitleData>>) {
  return (
    <div style={{ width: LAYOUT.colWidth }} className="flex items-baseline gap-2 text-xs text-dim">
      <span className="font-medium text-ink">{data.title}</span>
      <span className="font-mono">{data.count}</span>
    </div>
  );
}

/** Below this zoom card text gets too small to read; a wider flow pans instead. */
const MIN_FIT_ZOOM = 0.9;

/** When the floor applies, start the view at the top of the first column that has work, not the middle. */
const FIT = { padding: 0.06, maxZoom: 1, minZoom: MIN_FIT_ZOOM };
const TITLE_Y = -36;
function fitFromStart(rf: ReactFlowInstance, startX: number) {
  void rf.fitView(FIT).then(() => {
    const v = rf.getViewport();
    if (v.zoom <= MIN_FIT_ZOOM + 0.001) void rf.setViewport({ x: 16 - startX * v.zoom, y: 12 - TITLE_Y * v.zoom, zoom: v.zoom });
  });
}

const RESIZE_STEP = 40;
const ZOOM_BTN = 'flex h-7 w-7 items-center justify-center rounded border border-line bg-panel text-sm text-dim hover:bg-raise hover:text-ink';

const nodeTypes = { box: BoxNode, more: MoreNode, title: TitleNode } as unknown as NodeTypes;

export function Canvas({
  view,
  highlight,
  selectedId,
  onSelect,
}: {
  view: { project: string; items: CanvasItem[]; edges: { from: string; to: string }[] };
  highlight: StripKey | null;
  selectedId: string | null;
  onSelect(item: CanvasItem): void;
}) {
  const layout = useMemo(() => layoutCanvas(view), [view]);
  const { nodes, edges } = useMemo(() => {
    const nodes: Node[] = STAGES.map((s, i) => ({
      id: `title:${s}`,
      type: 'title',
      position: { x: i * (LAYOUT.colWidth + LAYOUT.colGap), y: TITLE_Y },
      data: { title: STAGE_TITLES[s], count: view.items.filter((it) => it.stage === s).length },
      draggable: false,
      selectable: false,
    }));
    for (const b of layout.boxes) {
      nodes.push({
        id: b.id,
        type: 'box',
        position: { x: b.x, y: b.y },
        data: { box: b, dim: highlight !== null && !matchesStrip(b.item, highlight), selected: b.id === selectedId, onSelect },
        draggable: false,
      });
    }
    for (const m of layout.more) nodes.push({ id: m.id, type: 'more', position: { x: m.x, y: m.y }, data: { more: m }, draggable: false, selectable: false });
    const edges: Edge[] = layout.edges.map((e) => ({
      id: `${e.from}>${e.to}`,
      source: e.from,
      target: e.to,
      type: 'smoothstep',
      animated: layout.boxes.find((b) => b.id === e.to)?.item.signal === 'running',
    }));
    return { nodes, edges };
  }, [layout, highlight, selectedId, onSelect, view.items]);

  const rows = Math.max(1, ...Object.values(layout.columns).map((c) => c.length));
  const auto = autoHeight(rows);
  const startX = startColumnX([...layout.boxes.map((b) => b.x), ...layout.more.map((m) => m.x)]);

  // A height the person dragged to is remembered in this browser; otherwise it follows the work.
  const [chosen, setChosen] = useState<number | null>(null);
  useEffect(() => {
    try {
      setChosen(storedHeight(localStorage.getItem(CANVAS_HEIGHT_KEY), window.innerHeight));
    } catch {}
  }, []);
  const height = chosen ?? auto;
  const remember = (h: number | null) => {
    setChosen(h);
    try {
      if (h === null) localStorage.removeItem(CANVAS_HEIGHT_KEY);
      else localStorage.setItem(CANVAS_HEIGHT_KEY, String(h));
    } catch {}
  };

  // Re-fit whenever the canvas changes size: the window, the drag handle, or the rail.
  const rf = useRef<ReactFlowInstance | null>(null);
  const startRef = useRef(startX);
  startRef.current = startX;
  const box = useRef<HTMLDivElement | null>(null);
  const fit = useCallback(() => {
    if (rf.current) fitFromStart(rf.current, startRef.current);
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [fit]);

  const drag = useRef<{ y: number; h: number } | null>(null);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, h: height };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) setChosen(clampHeight(drag.current.h + e.clientY - drag.current.y, window.innerHeight));
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
    remember(clampHeight(height, window.innerHeight));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const by = e.key === 'ArrowDown' ? RESIZE_STEP : e.key === 'ArrowUp' ? -RESIZE_STEP : 0;
    if (by) {
      e.preventDefault();
      remember(clampHeight(height + by, window.innerHeight));
    } else if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      remember(null);
    }
  };

  return (
    <div>
      <div
        ref={box}
        style={{ height }}
        className="relative w-full rounded-lg border border-line bg-bg [background-image:radial-gradient(var(--line)_1px,transparent_1px)] [background-size:20px_20px]"
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
          onInit={(inst) => {
            rf.current = inst;
            fit();
          }}
          minZoom={0.3}
          maxZoom={1.5}
          proOptions={{ hideAttribution: true }}
        />
        <div className="absolute right-2 top-2 z-10 flex gap-1" role="group" aria-label="Canvas zoom">
          <button type="button" className={ZOOM_BTN} aria-label="Zoom out" title="Zoom out" onClick={() => void rf.current?.zoomOut()}>
            −
          </button>
          <button type="button" className={ZOOM_BTN} aria-label="Zoom in" title="Zoom in" onClick={() => void rf.current?.zoomIn()}>
            +
          </button>
          <button type="button" className={`${ZOOM_BTN} w-auto px-2 text-xs`} title="Fit the work in view" onClick={fit}>
            Fit
          </button>
        </div>
      </div>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Canvas height. Drag, or use the up and down arrows; Enter resets."
        aria-valuenow={height}
        aria-valuemin={260}
        tabIndex={0}
        title="Drag to resize · double-click to reset"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => remember(null)}
        onKeyDown={onKeyDown}
        className="group flex h-3 cursor-row-resize touch-none items-center justify-center rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal"
      >
        <span className="h-1 w-12 rounded-full bg-line group-hover:bg-dim" aria-hidden />
      </div>
    </div>
  );
}
