'use client';

// The workflow drawn as a graph: the steps as small boxes, the lines between them, and the loops
// back. Where each one goes is decided in lib/workflowLayout.ts. The graph sits on a canvas in a
// frame of a fixed size: it is fitted to the frame, and can be moved and zoomed (the arithmetic is
// in lib/canvasView.ts). Phones get the steps as a list.

import { Minus, Plus } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { PipelineStage, PipelineStageId, PipelineView } from '@api/types.ts';
import { counts, stepNode, type stepDiff, type StepTone } from '../../lib/workflowGraph';
import { layoutWorkflow, GROUP, type EdgeTone, type Layout, type LayoutEdge, type LayoutLabel, type LayoutNode, type LoopLimits, type WorkflowViewMode } from '../../lib/workflowLayout';
import { CANVAS_FRAME_H, clampPan, FIT_PAD, fitView, gridOf, MAX_ZOOM, MIN_ZOOM, nudge, pinchView, READ_ZOOM, reveal, sameView, wheelPan, wheelZoom, zoomAbout, zoomStep, type Point, type Rect, type Size, type View } from '../../lib/canvasView';
import { StepNodeCard, type StepMark } from './StepNodeCard';

/** A press that moves less than this is a click on what is under it, not a drag of the canvas. */
const DRAG_START = 4;
/** How long a fit, a button's zoom or a step coming into view takes; a drag or a wheel follows the hand at once. */
const MOVE_MS = 200;
/** The frame's width less this is the room the layout plans for, as before the canvas could zoom. */
const LAYOUT_MARGIN = 32;

/** Who does a step: the colour of its diamond and the words for its tooltip. */
const WHO: Record<StepTone, { colour: string; who: string }> = {
  you: { colour: 'var(--you)', who: 'you' },
  agent: { colour: 'var(--agent)', who: 'an agent' },
  factory: { colour: 'var(--masna)', who: 'Masna' },
  off: { colour: 'var(--faint)', who: 'nobody' },
};

// The way forward is a quiet neutral; only a path that means something is coloured.
const RAIL = 'var(--faint)';
const STROKE: Record<EdgeTone, string> = { flow: RAIL, loop: 'var(--masna)', plan: 'var(--you)', bad: 'var(--bad)' };
const TEXT: Record<LayoutLabel['tone'], string> = { flow: 'var(--dim)', note: 'var(--dim)', good: 'var(--ok)', loop: 'var(--masna)', plan: 'var(--you)', bad: 'var(--bad)' };

/** The actor's mark: a small square stood on its corner. */
function Diamond({ colour }: { colour: string }) {
  return <span aria-hidden style={{ background: colour }} className="size-[7px] shrink-0 rotate-45 rounded-[2px]" />;
}

/** A line through the points with its corners rounded. */
function path(points: [number, number][], r = 8): string {
  const [first, ...rest] = points;
  let d = `M${first[0]} ${first[1]}`;
  rest.forEach((p, i) => {
    const next = rest[i + 1];
    if (!next) {
      d += ` L${p[0]} ${p[1]}`;
      return;
    }
    const prev = points[i];
    const toward = (from: [number, number]) => {
      const len = Math.hypot(from[0] - p[0], from[1] - p[1]) || 1;
      const k = Math.min(r, len / 2) / len;
      return [p[0] + (from[0] - p[0]) * k, p[1] + (from[1] - p[1]) * k];
    };
    const a = toward(prev);
    const b = toward(next);
    d += ` L${a[0]} ${a[1]} Q${p[0]} ${p[1]} ${b[0]} ${b[1]}`;
  });
  return d;
}

function Line({ e }: { e: LayoutEdge }) {
  const colour = STROKE[e.tone];
  const [a, b] = e.points.slice(-2);
  const angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  return (
    <g>
      <path d={path(e.points)} fill="none" stroke={colour} strokeWidth={1.5} strokeDasharray={e.tone === 'bad' ? '4 4' : undefined} />
      {e.joined ? (
        [e.points[0], e.points[e.points.length - 1]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r={3.5} fill="var(--panel)" stroke={colour} strokeWidth={1.5} />)
      ) : (
        <path d="M0 0 L-8 -4.5 L-8 4.5 Z" fill={colour} transform={`translate(${b[0]} ${b[1]}) rotate(${angle})`} />
      )}
    </g>
  );
}

type Activity = { text: string; kind: 'you' | 'stuck' | 'now' };

/** What a box says about the steps it stands for: what waits for you, else what is stuck, else what moves. */
function activity(stages: PipelineStage[], forYou: boolean): Activity | null {
  const c = stages.map(counts);
  const sum = (k: 'forYou' | 'stuck' | 'waiting') => c.reduce((n, x) => n + x[k], 0);
  if (forYou && sum('forYou')) return { text: `${sum('forYou')} for you`, kind: 'you' };
  if (sum('stuck')) return { text: `${sum('stuck')} stuck`, kind: 'stuck' };
  const moving = sum('waiting') - sum('stuck') - sum('forYou');
  return moving > 0 ? { text: `${moving} now`, kind: 'now' } : null;
}

const ROW_NOW: Record<Activity['kind'], string> = { you: 'text-you', stuck: 'text-bad', now: 'text-masna' };

/** The member to open for a box that stands for several steps: the one with something going on. */
function opens(stages: PipelineStage[], selected: PipelineStageId | null): PipelineStageId {
  if (selected !== null && stages.some((s) => s.id === selected)) return selected;
  const busy = stages.find((s) => counts(s).forYou) ?? stages.find((s) => counts(s).stuck) ?? stages.find((s) => counts(s).waiting);
  return (busy ?? stages.find((s) => s.id === 'review') ?? stages[0]).id;
}

// The mark sits on the left of the top edge, so it never covers the count badge on the right.
function Mark({ mark }: { mark: StepMark }) {
  return (
    <span className={`absolute -top-[9px] left-1.5 rounded-full px-1.5 font-mono text-[10.5px] font-medium leading-4 ${mark === 'new' ? 'bg-ok text-on-accent' : 'bg-panel text-you shadow-[inset_0_0_0_1px_var(--you)]'}`}>
      {mark === 'new' ? 'New' : 'Changed'}
    </span>
  );
}

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-masna';
const CARD = 'rounded-[10px] bg-sunk shadow-[inset_0_0_0_1px_var(--line-2)]';

interface BoxProps {
  node: LayoutNode;
  stages: Map<PipelineStageId, PipelineStage>;
  /** The step whose panel is open; null while none is. */
  selected: PipelineStageId | null;
  onSelect(id: PipelineStageId): void;
  markOf(id: PipelineStageId): StepMark | undefined;
  /** The graph draws "Your review", so what waits for you shows there, not on Merge. */
  review: boolean;
}

function Box({ node, stages, selected, onSelect, markOf, review }: BoxProps) {
  const place = { left: node.x, top: node.y, width: node.w, height: node.h };
  const members = node.ids.map((id) => stages.get(id)!).filter(Boolean);
  // Stand-ins point at a step drawn elsewhere, so they are never the selected box.
  const standIn = node.key === 'yours' || node.key === 'revert';

  if (node.rows) {
    return (
      <div style={place} className={`absolute overflow-hidden ${CARD}`} role="group" aria-label={node.title}>
        <p style={{ height: GROUP.head }} className="flex items-center px-3 text-xs text-dim">
          {node.title}
        </p>
        {node.rows.map((row) => {
          const s = stages.get(row.id)!;
          const { colour, who } = WHO[s.actor];
          const now = activity([s], true);
          const mark = markOf(row.id);
          return (
            <button
              key={row.id}
              type="button"
              onClick={() => onSelect(row.id)}
              aria-pressed={selected === row.id}
              title={`Done by ${who}`}
              style={{ height: GROUP.row }}
              className={`relative flex w-full items-center gap-2 border-t border-line px-3 text-left last:rounded-b-[10px] hover:bg-panel ${FOCUS} focus-visible:-outline-offset-2 ${selected === row.id ? 'bg-panel shadow-[inset_0_0_0_1.5px_var(--masna)]' : ''}`}
            >
              <Diamond colour={colour} />
              <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{row.title}</span>
              {mark ? (
                <span className={`font-mono text-[10.5px] font-medium ${mark === 'new' ? 'text-ok' : 'text-you'}`}>{mark === 'new' ? 'New' : 'Changed'}</span>
              ) : (
                <span className={`font-mono text-[11px] tabular-nums ${now ? `font-medium ${ROW_NOW[now.kind]}` : 'text-faint'}`}>{now?.text ?? (node.count ? s.stats.runs : '')}</span>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  const tone: StepTone = node.key === 'yours' ? 'you' : node.key === 'revert' || node.key === 'byhand' ? 'factory' : node.key === 'checks' || node.key === 'prfix' ? 'agent' : (members[0]?.actor ?? 'factory');
  const { colour, who } = WHO[tone];
  const forYou = node.key !== 'merge' || !review;
  const now = node.key === 'revert' || node.key === 'byhand' ? null : activity(members, forYou);
  const count = node.count && !standIn && members.length === 1 ? members[0].stats.runs : null;
  const marks = node.ids.map(markOf).filter(Boolean);
  const mark: StepMark | undefined = standIn ? undefined : marks.length === 0 ? undefined : marks.length === node.ids.length && marks.every((m) => m === 'new') ? 'new' : 'changed';
  const on = !standIn && selected !== null && node.ids.includes(selected);
  // The step that waits for the person is the one solid box on the canvas.
  const needs = now?.kind === 'you';
  const look = needs
    ? 'bg-you text-on-accent shadow-[0_0_26px_-6px_var(--you)]'
    : mark === 'new'
      ? 'bg-sunk shadow-[inset_0_0_0_1px_var(--ok)]'
      : mark === 'changed'
        ? 'border border-dashed border-you bg-sunk'
        : node.dashed
          ? 'border border-dashed border-line-2 bg-panel'
          : 'bg-sunk shadow-[inset_0_0_0_1px_var(--line-2)]';
  const box = `absolute flex items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] font-medium ${look} ${node.bad && !needs ? 'text-bad' : ''} ${on ? 'outline-[1.5px] outline-offset-2 outline-masna' : ''}`;
  const badge = now ? (now.kind === 'you' ? 'bg-ink text-panel' : 'text-on-accent') : '';
  const body = (
    <>
      <Diamond colour={needs ? 'var(--on-accent)' : node.bad ? 'var(--bad)' : colour} />
      <span className="min-w-0 flex-1 truncate">{node.title}</span>
      {count ? <span className={`shrink-0 font-mono text-[11px] tabular-nums ${needs ? 'opacity-70' : 'text-faint'}`}>{count}</span> : null}
      {now && (
        <span style={now.kind === 'you' ? undefined : { background: now.kind === 'stuck' ? 'var(--bad)' : colour }} className={`absolute -top-[9px] right-1.5 whitespace-nowrap rounded-full px-1.5 font-mono text-[10.5px] font-medium leading-4 ${badge}`}>
          {now.text}
        </span>
      )}
      {mark && <Mark mark={mark} />}
    </>
  );
  if (!members.length) return <div style={place} className={box}>{body}</div>;
  return (
    <button type="button" style={place} onClick={() => onSelect(node.key === 'yours' || node.key === 'revert' ? node.ids[0] : opens(members, selected))} aria-pressed={on} title={`Done by ${who}`} className={`${box} ${needs || mark || node.dashed ? 'hover:brightness-105' : 'hover:shadow-[inset_0_0_0_1px_var(--faint)]'} ${FOCUS}`}>
      {body}
    </button>
  );
}

function Drawing({ graph, ...box }: { graph: Layout } & Omit<BoxProps, 'node'>) {
  const { frame } = graph;
  return (
    <div style={{ width: graph.width, height: graph.height }} className="relative">
      {frame && (
        <div style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }} className="absolute rounded-[14px] border border-dashed border-line-2">
          <span className="absolute left-3.5 top-2.5 text-xs font-semibold text-dim">{frame.title}</span>
        </div>
      )}
      <svg aria-hidden width={graph.width} height={graph.height} className="absolute inset-0 overflow-visible">
        {graph.edges.map((e) => (
          <Line key={e.key} e={e} />
        ))}
        {graph.labels.map((l) => (
          // The halo in the canvas colour keeps the words readable where they sit on a line.
          <text key={`${l.text}-${l.x}-${l.y}`} x={l.x} y={l.y} dy="0.35em" textAnchor={l.anchor} fill={TEXT[l.tone]} stroke="var(--panel)" strokeWidth={8} paintOrder="stroke" className="font-mono text-[11px] font-medium">
            {l.text}
          </text>
        ))}
      </svg>
      {graph.nodes.map((n) => (
        <Box key={n.key} node={n} {...box} />
      ))}
    </div>
  );
}

/** Where a step is drawn, in the graph's own measures: its box, or its row inside a group. */
function stepRect(graph: Layout, id: PipelineStageId): Rect | null {
  for (const n of graph.nodes) {
    if (n.key === 'yours' || n.key === 'revert' || !n.ids.includes(id)) continue;
    const row = n.rows?.findIndex((r) => r.id === id) ?? -1;
    return row >= 0 ? { x: n.x, y: n.y + GROUP.head + row * GROUP.row, w: n.w, h: GROUP.row } : { x: n.x, y: n.y, w: n.w, h: n.h };
  }
  return null;
}

/**
 * Where the canvas was left, for each project and view, for as long as the page is open: coming
 * back from a step or from another page finds the graph where it was. `fitted` means nobody moved
 * it, so it is fitted again to whatever the frame is then.
 */
interface Place {
  view: View;
  fitted: boolean;
  room: number;
}
const PLACES = new Map<string, Place>();

const ZOOM_BUTTON = 'grid h-7 min-w-7 place-items-center rounded-md px-1.5 text-dim hover:bg-panel hover:text-ink focus-visible:outline-2 focus-visible:outline-masna disabled:pointer-events-none disabled:opacity-40';

export function WorkflowGraph({
  view,
  mode,
  limits,
  selected,
  onSelect,
  legend,
  preview,
  diff,
  place = '',
  panelOpen = false,
}: {
  view: PipelineView;
  mode: WorkflowViewMode;
  limits: LoopLimits;
  selected: PipelineStageId | null;
  onSelect(id: PipelineStageId): void;
  /** Drawn in the row above the canvas: the view switch and who does what. */
  legend?: ReactNode;
  /** The graph shows unsaved workflow changes. */
  preview?: boolean;
  /** While previewing: how the steps differ from the saved workflow. */
  diff?: ReturnType<typeof stepDiff> | null;
  /** Names whose canvas this is (the project), so where it was left is remembered for each. */
  place?: string;
  /** A panel is open beside the canvas and has taken some of its width. */
  panelOpen?: boolean;
}) {
  const markOf = (id: PipelineStageId): StepMark | undefined => (diff?.added.has(id) ? 'new' : diff?.changed.has(id) ? 'changed' : undefined);
  const frameEl = useRef<HTMLDivElement>(null);
  /** The frame's size; null until it is measured, and until then nothing is drawn in it. */
  const [frame, setFrame] = useState<Size | null>(null);
  useEffect(() => {
    const el = frameEl.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width: w, height: h } = entry.contentRect;
      if (w > 0 && h > 0) setFrame((f) => (f && f.w === w && f.h === h ? f : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const key = `${place}|${mode}`;
  // The width the layout plans for. It changes only when the graph is fitted, so a frame that
  // narrows beside a panel does not rearrange the steps under the reader.
  const [room, setRoom] = useState(900);
  const graph = useMemo(() => layoutWorkflow(view, mode, limits, room), [view, mode, limits.fixRounds, limits.ciFixRounds, room]); // eslint-disable-line react-hooks/exhaustive-deps
  const [at, setAt] = useState<View | null>(null);
  /** Nobody has moved or zoomed the graph since it was fitted. */
  const fitted = useRef(true);
  /** The last change was asked for by a button, a key or the page, so it glides; a drag or a wheel does not. */
  const [glide, setGlide] = useState(false);
  const glideOff = useRef<ReturnType<typeof setTimeout>>(undefined);
  const live = useRef({ at, graph, frame, room, key });
  live.current = { at, graph, frame, room, key };

  const go = useCallback((next: View | ((v: View) => View), how: { glide?: boolean; byHand?: boolean } = {}) => {
    if (how.byHand) fitted.current = false;
    clearTimeout(glideOff.current);
    setGlide(Boolean(how.glide));
    if (how.glide) glideOff.current = setTimeout(() => setGlide(false), MOVE_MS + 40);
    setAt((v) => {
      if (!v && typeof next === 'function') return v;
      const to = typeof next === 'function' ? next(v!) : next;
      return v && sameView(v, to) ? v : to;
    });
  }, []);
  useEffect(() => () => clearTimeout(glideOff.current), []);

  /**
   * The graph in the frame. The steps are laid out again for the frame's width as it is now.
   * `whole` (the Fit button and the 0 key) shows all of it however small; the page's own fits stop
   * where the words can still be read, and a graph wider than that starts at its beginning.
   * Left out, the last choice stands: a window resized after Fit keeps showing all of it.
   */
  const whole = useRef(false);
  const fit = useCallback(
    (glide: boolean, all?: boolean) => {
      if (all !== undefined) whole.current = all;
      const f = live.current.frame;
      if (!f) return;
      const to = Math.max(320, f.w - LAYOUT_MARGIN);
      const g = to === live.current.room ? live.current.graph : layoutWorkflow(view, mode, limits, to);
      fitted.current = true;
      setRoom(to);
      go(fitView({ w: g.width, h: g.height }, f, FIT_PAD, whole.current ? MIN_ZOOM : READ_ZOOM), { glide });
    },
    [view, mode, limits.fixRounds, limits.ciFixRounds, go], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // When to fit: on the first load, on a change of view, when the graph itself changes size, and
  // when the frame does while nobody has moved the graph and no panel is taking its width. Any
  // other change of the frame leaves the graph where it is.
  const seen = useRef<{ key: string; fw: number; fh: number; gw: number; gh: number } | null>(null);
  useLayoutEffect(() => {
    if (!frame) return;
    const was = seen.current;
    seen.current = { key, fw: frame.w, fh: frame.h, gw: graph.width, gh: graph.height };
    if (!was || was.key !== key) {
      const left = PLACES.get(key);
      if (left && !left.fitted) {
        fitted.current = false;
        setRoom(left.room);
        go(clampPan(left.view, { w: graph.width, h: graph.height }, frame), { glide: Boolean(was) });
      } else fit(Boolean(was), false);
      return;
    }
    const resized = was.fw !== frame.w || was.fh !== frame.h;
    const regrown = was.gw !== graph.width || was.gh !== graph.height;
    if (fitted.current && (regrown || (resized && !panelOpen))) fit(true);
    else if (resized || regrown) go((v) => clampPan(v, { w: graph.width, h: graph.height }, frame));
  }, [key, frame, graph.width, graph.height, panelOpen, fit, go]);

  useEffect(() => {
    if (at && seen.current?.key === key) PLACES.set(key, { view: at, fitted: fitted.current, room });
  }, [at, room, key]);

  // The open step stays in sight: when it is picked, and when a panel opening beside the canvas
  // would cover it. The graph moves only as far as that takes.
  const selectedRect = selected ? stepRect(graph, selected) : null;
  const rectKey = selectedRect ? `${selectedRect.x},${selectedRect.y},${selectedRect.w},${selectedRect.h}` : '';
  useEffect(() => {
    if (!frame || !selectedRect) return;
    go((v) => reveal(v, selectedRect, frame), { glide: true });
  }, [rectKey, frame, go]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoomTo = (k: number) => {
    const f = live.current.frame;
    if (f) go((v) => clampPan(zoomAbout(v, { x: f.w / 2, y: f.h / 2 }, k), size(), f), { glide: true, byHand: true });
  };
  const size = (): Size => ({ w: live.current.graph.width, h: live.current.graph.height });

  // Dragging and pinching. One pointer down and moved past a few pixels drags the canvas; a second
  // one turns it into a pinch. A press that did not move is left alone, so it is still a click on
  // the step under it.
  const fingers = useRef(new Map<number, Point>());
  const drag = useRef<{ from: Point; view: View; moved: boolean } | null>(null);
  const pinch = useRef<{ view: View; mid: Point; gap: number } | null>(null);
  const swallowClick = useRef(false);
  const [dragging, setDragging] = useState(false);
  const inFrame = (e: { clientX: number; clientY: number }): Point => {
    const r = frameEl.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const twoFingers = () => {
    const [a, b] = [...fingers.current.values()];
    return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, gap: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const v = live.current.at;
    if (!v || (e.pointerType === 'mouse' && e.button !== 0)) return;
    fingers.current.set(e.pointerId, inFrame(e));
    if (fingers.current.size === 1) drag.current = { from: inFrame(e), view: v, moved: false };
    else if (fingers.current.size === 2) {
      pinch.current = { view: v, ...twoFingers() };
      if (drag.current) drag.current.moved = true;
      setDragging(true);
    }
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const f = live.current.frame;
    if (!f || !fingers.current.has(e.pointerId)) return;
    const p = inFrame(e);
    fingers.current.set(e.pointerId, p);
    if (pinch.current && fingers.current.size >= 2) {
      const now = twoFingers();
      go(clampPan(pinchView(pinch.current, now.mid, now.gap), size(), f), { byHand: true });
      return;
    }
    const d = drag.current;
    if (!d) return;
    const dx = p.x - d.from.x;
    const dy = p.y - d.from.y;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < DRAG_START) return;
      d.moved = true;
      setDragging(true);
      // From here the frame gets every move, also outside it, and the step under the press gets no click.
      frameEl.current?.setPointerCapture(e.pointerId);
    }
    go(clampPan({ ...d.view, x: d.view.x + dx, y: d.view.y + dy }, size(), f), { byHand: true });
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!fingers.current.delete(e.pointerId)) return;
    const v = live.current.at;
    if (fingers.current.size === 1 && v) {
      // One finger of a pinch stays down: it goes on as a drag from where the graph is now.
      pinch.current = null;
      drag.current = { from: [...fingers.current.values()][0], view: v, moved: true };
      return;
    }
    if (fingers.current.size > 0) return;
    pinch.current = null;
    if (drag.current?.moved) {
      // The click that follows a drag belongs to the drag.
      swallowClick.current = true;
      setTimeout(() => (swallowClick.current = false), 0);
    }
    drag.current = null;
    setDragging(false);
  };

  // The wheel. With Ctrl or Cmd (which is also what a trackpad pinch sends) it zooms about the
  // pointer. Without, the canvas acts like any box that scrolls: it moves the graph only where the
  // graph is larger than the frame, and at its end, or when the graph fits, the page scrolls.
  useEffect(() => {
    const el = frameEl.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const { at: v, frame: f, graph: g } = live.current;
      if (!v || !f) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? f.h : 1;
      const content = { w: g.width, h: g.height };
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        go(clampPan(zoomAbout(v, inFrame(e), wheelZoom(v.k, e.deltaY * unit)), content, f), { byHand: true });
        return;
      }
      const moved = wheelPan(v, e.deltaX * unit, e.deltaY * unit, content, f);
      if (!moved.used) return;
      e.preventDefault();
      go(moved.view, { byHand: true });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [go]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const { at: v, frame: f } = live.current;
    if (!v || !f || e.ctrlKey || e.metaKey || e.altKey) return;
    const step = e.shiftKey ? 160 : 48;
    const by: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (e.key === '+' || e.key === '=') zoomTo(zoomStep(v.k, 1));
    else if (e.key === '-' || e.key === '_') zoomTo(zoomStep(v.k, -1));
    else if (e.key === '0') fit(true, true);
    else if (by[e.key]) go((now) => clampPan({ ...now, x: now.x + by[e.key][0], y: now.y + by[e.key][1] }, size(), f), { glide: true, byHand: true });
    else return;
    e.preventDefault();
  };

  const stages = new Map(view.stages.map((s) => [s.id, s]));
  const review = graph.nodes.some((n) => n.key === 'yours');
  const grid = at ? gridOf(at) : null;
  const move = glide ? `motion-safe:transition-[transform,background-position,background-size] motion-safe:duration-200 motion-safe:ease-out` : '';
  const percent = at ? Math.round(at.k * 100) : 100;

  return (
    <>
      <div className={`hidden min-w-0 shrink-0 flex-col gap-2.5 rounded-xl bg-sunk p-3 md:flex ${preview ? 'border border-dashed border-you' : 'shadow-[inset_0_0_0_1px_var(--line)]'}`} role="group" aria-label="Workflow steps">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {legend}
          {preview && (
            <div role="status" className="ml-auto flex flex-wrap items-center justify-end gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-panel px-2.5 py-1 font-medium text-you shadow-[inset_0_0_0_1px_var(--you)]">
                <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-you motion-reduce:animate-none" />
                Preview of unsaved changes
              </span>
              {diff && diff.added.size > 0 && (
                <span>
                  {diff.added.size} new step{diff.added.size === 1 ? '' : 's'}
                </span>
              )}
              {diff && diff.changed.size > 0 && (
                <span>
                  {diff.changed.size} step{diff.changed.size === 1 ? '' : 's'} run differently
                </span>
              )}
              {diff && diff.removed.length > 0 && (
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-dim">Dropped:</span>
                  {diff.removed.map((r) => (
                    <span key={r.id} className="rounded border border-bad/40 px-1 text-bad line-through decoration-bad/60">
                      {r.title}
                    </span>
                  ))}
                </span>
              )}
            </div>
          )}
        </div>
        {/* The frame: the same size in every view. The dots move and grow with the graph, so a
            drag reads as moving the sheet the graph is drawn on, as in a drawing tool. */}
        <div
          ref={frameEl}
          data-canvas
          tabIndex={0}
          role="group"
          aria-label="Workflow canvas"
          aria-describedby="wf-canvas-keys"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onClickCapture={(e) => {
            if (!swallowClick.current) return;
            e.preventDefault();
            e.stopPropagation();
          }}
          onFocusCapture={(e) => {
            // A step reached with Tab while it is outside the frame is brought in.
            const el = e.target as HTMLElement;
            const f = live.current.frame;
            if (!f || el === e.currentTarget || !el.matches(':focus-visible') || el.closest('[data-canvas-tools]')) return;
            const r = el.getBoundingClientRect();
            const o = inFrame({ clientX: r.left, clientY: r.top });
            const d = nudge({ x: o.x, y: o.y, w: r.width, h: r.height }, f);
            if (d.x || d.y) go((v) => ({ ...v, x: v.x + d.x, y: v.y + d.y }), { glide: true });
          }}
          onKeyDown={onKeyDown}
          style={grid ? { backgroundSize: `${grid.size}px ${grid.size}px`, backgroundPosition: `${grid.x}px ${grid.y}px` } : undefined}
          className={`sf-dots relative ${CANVAS_FRAME_H} min-w-0 touch-none overflow-clip rounded-[10px] shadow-[inset_0_0_0_1px_var(--line)] select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-masna ${dragging ? 'cursor-grabbing [&_button]:cursor-grabbing' : 'cursor-grab [&_button]:cursor-pointer'} ${move}`}
        >
          <p id="wf-canvas-keys" className="sr-only">
            Drag to move the graph. Hold Ctrl or Cmd and scroll, or pinch, to zoom. With the canvas focused: plus and minus zoom, 0 fits the graph, the arrow keys move it.
          </p>
          {at && (
            <div style={{ transform: `translate(${at.x}px, ${at.y}px) scale(${at.k})` }} className={`absolute top-0 left-0 origin-top-left ${move}`}>
              <Drawing graph={graph} stages={stages} selected={selected} onSelect={onSelect} markOf={markOf} review={review} />
            </div>
          )}
          <div
            data-canvas-tools
            role="group"
            aria-label="Zoom"
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute right-2.5 bottom-2.5 flex cursor-default items-center gap-px rounded-lg bg-sunk p-0.5 text-xs shadow-[inset_0_0_0_1px_var(--line-2)]"
          >
            <button type="button" className={ZOOM_BUTTON} onClick={() => zoomTo(zoomStep(percent / 100, -1))} disabled={!at || at.k <= MIN_ZOOM} aria-label="Zoom out" title="Zoom out (−)">
              <Minus aria-hidden className="size-3.5" />
            </button>
            <button type="button" className={`${ZOOM_BUTTON} w-[46px] font-mono text-[11px] tabular-nums`} onClick={() => fit(true, true)} aria-label={`Zoom ${percent}%. Fit the graph to the frame`} title="Fit the graph to the frame (0)">
              {percent}%
            </button>
            <button type="button" className={ZOOM_BUTTON} onClick={() => zoomTo(zoomStep(percent / 100, 1))} disabled={!at || at.k >= MAX_ZOOM} aria-label="Zoom in" title="Zoom in (+)">
              <Plus aria-hidden className="size-3.5" />
            </button>
            <span aria-hidden className="mx-0.5 h-4 w-px bg-line" />
            <button type="button" className={`${ZOOM_BUTTON} px-2 font-medium`} onClick={() => fit(true, true)} title="Fit the graph to the frame (0)">
              Fit
            </button>
          </div>
        </div>
      </div>
      <ol className="flex flex-col gap-2 md:hidden" aria-label="Workflow steps">
        {view.stages
          .filter((s) => s.on)
          .map((s) => (
            <li key={s.id}>
              <StepNodeCard node={stepNode(s)} mark={markOf(s.id)} selected={s.id === selected} onSelect={() => onSelect(s.id)} />
            </li>
          ))}
      </ol>
    </>
  );
}
