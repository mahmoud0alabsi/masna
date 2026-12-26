'use client';

// Where one task is, as steps in three lanes: you, the agents, Masna. Which steps there are, what
// each says and where each box and line goes is decided in lib/taskLanes.ts; this only draws it.
// Wider than its box it scrolls sideways; phones get the same steps as a list.

import { Check, Minus, X } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type React from 'react';
import type { StepState } from '../../lib/runRounds';
import { estimateText, factText, LANE_NAMES, LANE_WORDS, LANES, placeLanes, stepLabel, type Lane, type LaneStep, type Measure, type Point, type TaskLanes } from '../../lib/taskLanes';

const COLOUR: Record<Lane, string> = { you: 'var(--you)', agent: 'var(--agent)', masna: 'var(--masna)' };
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-main';

/** The one filled step: live in its actor's colour, or stuck in red. */
const filled = (s: LaneStep) => s.state === 'now' || s.state === 'needs' || s.state === 'stuck';
const quiet = (s: LaneStep) => s.state === 'todo' || s.state === 'skipped';
const fill = (s: LaneStep) => (s.state === 'stuck' ? 'var(--bad)' : COLOUR[s.lane]);

/** A line through the points with its corners rounded. */
function path(points: Point[], r = 6): string {
  const [first, ...rest] = points;
  let d = `M${first[0]} ${first[1]}`;
  rest.forEach((p, i) => {
    const next = rest[i + 1];
    if (!next) {
      d += ` L${p[0]} ${p[1]}`;
      return;
    }
    const prev = points[i];
    const toward = (from: Point) => {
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

/** The round mark on a step's corner: a tick, a cross, or the dot of the step that is live. */
function Mark({ s, className = '' }: { s: LaneStep; className?: string }) {
  if (quiet(s)) return null;
  const live = s.state === 'now' || s.state === 'needs';
  const Icon = s.state === 'done' ? Check : s.state === 'stuck' || s.state === 'bad' ? X : s.state === 'warn' ? Minus : null;
  const colour = filled(s) ? 'var(--ink)' : s.state === 'bad' ? 'var(--bad)' : s.state === 'warn' ? 'var(--faint)' : COLOUR[s.lane];
  return (
    <span aria-hidden style={{ background: colour }} className={`grid size-4 shrink-0 place-items-center rounded-full ring-2 ring-panel ${filled(s) ? 'text-panel' : 'text-on-accent'} ${className}`}>
      {Icon && <Icon className="size-2.5" strokeWidth={3.6} />}
      {live && <span className="size-1.5 rounded-full bg-panel motion-safe:animate-pulse" />}
    </span>
  );
}

function boxLook(s: LaneStep): { className: string; style: CSSProperties } {
  if (filled(s)) return { className: 'text-on-accent', style: { background: fill(s), boxShadow: s.state === 'stuck' ? undefined : `0 0 26px -6px ${fill(s)}` } };
  if (quiet(s)) return { className: 'text-faint outline-1 -outline-offset-1 outline-dashed outline-line-2', style: {} };
  return { className: 'bg-sunk text-ink shadow-card', style: {} };
}

function Words({ s }: { s: LaneStep }) {
  const fact = factText(s);
  return (
    <span className="flex min-w-0 flex-col leading-[1.2]">
      <span className="truncate text-[12.5px] font-medium">{s.title}</span>
      {fact && <span className={`truncate font-mono text-[10px] ${filled(s) ? '' : s.state === 'bad' ? 'text-bad' : 'text-faint'}`}>{fact}</span>}
    </span>
  );
}

const ARROW_UP = (p: Point) => `M${p[0]} ${p[1]} l-4 6 h8z`;
const ARROW_DOWN = (p: Point) => `M${p[0]} ${p[1]} l-4 -6 h8z`;

/** What a click on a step does: watch the agent at work on it, else show it in the timeline. */
function useOpen(onOpen: (at: string) => void, onWatch?: () => void) {
  return (s: LaneStep): (() => void) | null => {
    if (s.state === 'now' && s.lane === 'agent' && onWatch) return onWatch;
    return s.at ? () => onOpen(s.at!) : null;
  };
}

/**
 * How wide words are in the faces the steps are set in, read from two hidden samples once the
 * fonts are in. Until then the widths are estimated, which is close.
 */
function useMeasure(title: React.RefObject<HTMLSpanElement | null>, fact: React.RefObject<HTMLSpanElement | null>): Measure {
  const [measure, setMeasure] = useState<Measure>(() => estimateText);
  useEffect(() => {
    let gone = false;
    const read = () => {
      const ctx = document.createElement('canvas').getContext('2d');
      if (gone || !ctx || !title.current || !fact.current) return;
      const fonts = { title: getComputedStyle(title.current).font, fact: getComputedStyle(fact.current).font };
      const seen = new Map<string, number>();
      setMeasure(() => (text: string, kind: 'title' | 'fact') => {
        const key = `${kind}:${text}`;
        let w = seen.get(key);
        if (w === undefined) {
          ctx.font = fonts[kind];
          // One pixel to spare, so rounding never cuts the last letter.
          w = Math.ceil(ctx.measureText(text).width) + 1;
          seen.set(key, w);
        }
        return w;
      });
    };
    read();
    void document.fonts?.ready.then(read);
    return () => {
      gone = true;
    };
  }, [title, fact]);
  return measure;
}

function LaneMap({ lanes, open }: { lanes: TaskLanes; open: (s: LaneStep) => (() => void) | null }) {
  const scroller = useRef<HTMLDivElement>(null);
  const titleSample = useRef<HTMLSpanElement>(null);
  const factSample = useRef<HTMLSpanElement>(null);
  const measure = useMeasure(titleSample, factSample);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const read = () => setRoom(el.clientWidth);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const g = placeLanes(lanes, room || 900, measure);
  const at = lanes.steps.find(filled)?.key;
  useEffect(() => {
    // Wider than its box: bring the step the task is on into view.
    const el = scroller.current;
    const box = g.boxes.find((b) => b.key === at);
    if (el && box && el.scrollWidth > el.clientWidth + 2) el.scrollLeft = Math.max(0, box.x - el.clientWidth * 0.6);
    // Only when the room or the current step changes, not on every redraw.
  }, [room, at]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={scroller} className="hidden overflow-x-auto pb-1 sm:block">
      <div className="relative" style={{ width: g.width, height: g.height }}>
        <span aria-hidden className="invisible absolute">
          <span ref={titleSample} className="text-[12.5px] font-medium" />
          <span ref={factSample} className="font-mono text-[10px]" />
        </span>
        {LANES.map((l, i) => (
          <div key={l} aria-hidden className={`absolute left-0 ${i ? 'border-t border-dashed border-line' : ''}`} style={{ top: i * g.laneHeight, height: g.laneHeight, width: g.width }}>
            <span className="absolute top-px left-1.5 font-mono text-[10.5px] leading-[14px]" style={{ color: COLOUR[l] }}>
              {LANE_NAMES[l]}
            </span>
          </div>
        ))}
        <svg aria-hidden width={g.width} height={g.height} className="absolute inset-0 overflow-visible">
          {g.lines.map((l, i) => (
            <path key={i} d={path(l.points)} fill="none" stroke={l.done ? 'var(--faint)' : 'var(--line-2)'} strokeWidth={1.5} strokeDasharray={l.done ? undefined : '3 4'} />
          ))}
          {g.loops.map((l, i) => (
            <g key={i} stroke="var(--masna)" fill="var(--masna)">
              <path d={`M${l.up[0][0]} ${l.up[0][1]} L${l.up[1][0]} ${l.up[1][1] + 5}`} strokeWidth={1.5} fill="none" />
              <path d={ARROW_UP(l.up[1])} stroke="none" />
              <path d={`M${l.down[0][0]} ${l.down[0][1]} L${l.down[1][0]} ${l.down[1][1] - 5}`} strokeWidth={1.5} fill="none" />
              <path d={ARROW_DOWN(l.down[1])} stroke="none" />
            </g>
          ))}
        </svg>
        <ol aria-label="Steps" className="contents">
          {lanes.steps.map((s) => {
            const b = g.boxes.find((x) => x.key === s.key)!;
            const look = boxLook(s);
            const go = open(s);
            const cls = `absolute flex items-center rounded-[10px] text-left ${look.className}`;
            const style = { left: b.x, top: b.y, width: b.w, height: b.h, paddingInline: b.pad, ...look.style };
            const inner = (
              <>
                <Mark s={s} className="absolute -top-[7px] -right-1.5" />
                <Words s={s} />
              </>
            );
            return (
              <li key={s.key} className="contents">
                {go ? (
                  <button type="button" onClick={go} title={stepLabel(s)} aria-label={stepLabel(s)} className={`${cls} hover:brightness-110 ${FOCUS}`} style={style}>
                    {inner}
                  </button>
                ) : (
                  <div title={stepLabel(s)} className={cls} style={style}>
                    <span className="sr-only">{stepLabel(s)}</span>
                    <span aria-hidden className="contents">{inner}</span>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

const WORD_INK: Partial<Record<StepState, string>> = { needs: 'text-you', stuck: 'text-bad', bad: 'text-bad' };

/** The same steps, one per row, for a screen too narrow for the map. */
function List({ lanes, open }: { lanes: TaskLanes; open: (s: LaneStep) => (() => void) | null }) {
  return (
    <ol aria-label="Steps" className="flex flex-col overflow-hidden rounded-[10px] ring-1 ring-line ring-inset sm:hidden">
      {lanes.steps.map((s, i) => {
        const go = open(s);
        const live = filled(s);
        const row = (
          <>
            <span className="grid w-4 shrink-0 place-items-center">{quiet(s) ? <span aria-hidden className="size-2.5 rounded-full border border-dashed border-faint" /> : <Mark s={s} className="ring-0" />}</span>
            <span className={`min-w-0 flex-1 truncate text-[13px] ${live ? 'font-medium' : ''} ${quiet(s) ? 'text-faint' : 'text-ink'}`}>
              {s.title}
              <span className="ml-2 font-mono text-[10.5px]" style={{ color: quiet(s) ? undefined : COLOUR[s.lane] }}>
                {LANE_NAMES[s.lane]}
              </span>
            </span>
            <span className={`shrink-0 font-mono text-[11px] ${WORD_INK[s.state] ?? (s.state === 'now' ? 'text-ink' : 'text-dim')}`}>
              {s.fact || (s.state === 'done' ? '' : LANE_WORDS[s.state])}
            </span>
            <span className="sr-only">, {LANE_WORDS[s.state]}</span>
          </>
        );
        const cls = `flex h-9 w-full items-center gap-2.5 px-3 text-left ${i ? 'border-t border-line' : ''} ${live ? 'bg-sunk' : ''}`;
        return (
          <li key={s.key}>
            {go ? (
              <button type="button" onClick={go} className={`${cls} hover:bg-sunk ${FOCUS} focus-visible:-outline-offset-2`}>
                {row}
              </button>
            ) : (
              <div className={cls}>{row}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function TaskPipeline({ lanes, onOpen, onWatch }: {
  lanes: TaskLanes;
  /** Shows a step's entry in the timeline. */
  onOpen(at: string): void;
  /** Opens the agent that is working now, when one is. */
  onWatch?: () => void;
}) {
  const open = useOpen(onOpen, onWatch);
  return (
    <section aria-label="Where this task is">
      <LaneMap lanes={lanes} open={open} />
      <List lanes={lanes} open={open} />
    </section>
  );
}
