'use client';

// The workflow drawn as a graph: the steps as small boxes, the lines between them, and the loops
// back. Where each one goes is decided in lib/workflowLayout.ts. Phones get the steps as a list.

import { Factory, Sparkles, User } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { PipelineStage, PipelineStageId, PipelineView } from '@api/types.ts';
import { counts, stepNode, type stepDiff, type StepTone } from '../../lib/workflowGraph';
import { layoutWorkflow, GROUP, type EdgeTone, type Layout, type LayoutEdge, type LayoutLabel, type LayoutNode, type LoopLimits, type WorkflowViewMode } from '../../lib/workflowLayout';
import { StepNodeCard, type StepMark } from './StepNodeCard';

/** Below this the text gets too small to read, so a wider graph scrolls sideways instead. */
const MIN_SCALE = 0.75;

const ICON: Record<StepTone, { Icon: typeof User; cls: string; who: string }> = {
  you: { Icon: User, cls: 'text-amber', who: 'you' },
  agent: { Icon: Sparkles, cls: 'text-violet', who: 'an agent' },
  factory: { Icon: Factory, cls: 'text-st-working', who: 'the factory' },
  off: { Icon: Factory, cls: 'text-dim', who: 'nobody' },
};

const RAIL = 'color-mix(in srgb, var(--dim) 42%, var(--bg))';
const STROKE: Record<EdgeTone, string> = { flow: RAIL, loop: 'var(--st-working)', plan: 'var(--st-needs)', bad: 'var(--st-stuck)' };
const TEXT: Record<LayoutLabel['tone'], string> = { flow: 'var(--dim)', note: 'var(--dim)', good: 'var(--st-done)', loop: 'var(--st-working)', plan: 'var(--st-needs)', bad: 'var(--st-stuck)' };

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
      <path d={path(e.points)} fill="none" stroke={colour} strokeWidth={e.tone === 'flow' ? 2 : 1.5} strokeDasharray={e.tone === 'bad' ? '4 4' : undefined} />
      {e.joined ? (
        [e.points[0], e.points[e.points.length - 1]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r={3.5} fill="var(--panel)" stroke={colour} strokeWidth={1.5} />)
      ) : (
        <path d="M0 0 L-8 -4.5 L-8 4.5 Z" fill={colour} transform={`translate(${b[0]} ${b[1]}) rotate(${angle})`} />
      )}
    </g>
  );
}

/** What a box says about the steps it stands for: what waits for you, else what is stuck, else what moves. */
function activity(stages: PipelineStage[], forYou: boolean): { text: string; cls: string } | null {
  const c = stages.map(counts);
  const sum = (k: 'forYou' | 'stuck' | 'waiting') => c.reduce((n, x) => n + x[k], 0);
  if (forYou && sum('forYou')) return { text: `${sum('forYou')} for you`, cls: 'font-semibold text-st-needs' };
  if (sum('stuck')) return { text: `${sum('stuck')} stuck`, cls: 'font-semibold text-st-stuck' };
  const moving = sum('waiting') - sum('stuck') - sum('forYou');
  return moving > 0 ? { text: `${moving} now`, cls: 'font-medium text-st-working' } : null;
}

/** The member to open for a box that stands for several steps: the one with something going on. */
function opens(stages: PipelineStage[], selected: PipelineStageId): PipelineStageId {
  if (stages.some((s) => s.id === selected)) return selected;
  const busy = stages.find((s) => counts(s).forYou) ?? stages.find((s) => counts(s).stuck) ?? stages.find((s) => counts(s).waiting);
  return (busy ?? stages.find((s) => s.id === 'review') ?? stages[0]).id;
}

function Mark({ mark }: { mark: StepMark }) {
  return (
    <span className={`absolute -top-2 right-2 rounded px-1 text-[10px] font-semibold leading-4 ${mark === 'new' ? 'bg-st-done text-on-accent' : 'border border-st-needs/60 bg-panel text-st-needs'}`}>
      {mark === 'new' ? 'New' : 'Changed'}
    </span>
  );
}

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-st-working';

interface BoxProps {
  node: LayoutNode;
  stages: Map<PipelineStageId, PipelineStage>;
  selected: PipelineStageId;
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
      <div style={place} className="absolute rounded-lg border border-line bg-panel shadow-[0_1px_2px_rgb(0_0_0/0.06)]" role="group" aria-label={node.title}>
        <p style={{ height: GROUP.head }} className="flex items-center px-3 text-xs font-semibold text-dim">
          {node.title}
        </p>
        {node.rows.map((row) => {
          const s = stages.get(row.id)!;
          const { Icon, cls, who } = ICON[s.actor];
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
              className={`relative flex w-full items-center gap-2 border-t border-line px-3 text-left last:rounded-b-lg hover:bg-raise ${FOCUS} ${selected === row.id ? 'bg-raise shadow-[inset_0_0_0_2px_var(--st-working)]' : ''}`}
            >
              <Icon aria-hidden className={`size-3.5 shrink-0 ${cls}`} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{row.title}</span>
              {mark ? (
                <span className={`text-[10px] font-semibold ${mark === 'new' ? 'text-st-done' : 'text-st-needs'}`}>{mark === 'new' ? 'New' : 'Changed'}</span>
              ) : (
                <span className={`text-xs ${now?.cls ?? 'text-dim/70'}`}>{now?.text ?? (node.count ? s.stats.runs : '')}</span>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  const tone: StepTone = node.key === 'yours' ? 'you' : node.key === 'revert' || node.key === 'byhand' ? 'factory' : node.key === 'checks' || node.key === 'prfix' ? 'agent' : (members[0]?.actor ?? 'factory');
  const { Icon, cls, who } = ICON[tone];
  const forYou = node.key !== 'merge' || !review;
  const now = node.key === 'revert' || node.key === 'byhand' ? null : activity(members, forYou);
  const count = node.count && !standIn && members.length === 1 ? members[0].stats.runs : null;
  const marks = node.ids.map(markOf).filter(Boolean);
  const mark: StepMark | undefined = standIn ? undefined : marks.length === 0 ? undefined : marks.length === node.ids.length && marks.every((m) => m === 'new') ? 'new' : 'changed';
  const on = !standIn && node.ids.includes(selected);
  const border = mark === 'new' ? 'border-st-done' : mark === 'changed' ? 'border-st-needs/70 border-dashed' : node.bad ? 'border-st-stuck/60 border-dashed' : now?.cls.includes('needs') ? 'border-amber/70' : node.dashed ? 'border-dashed border-dim/50' : 'border-line';
  const box = `absolute flex items-center gap-2 rounded-lg border bg-panel px-2.5 text-left ${node.dashed ? '' : 'shadow-[0_1px_2px_rgb(0_0_0/0.06)]'} ${border} ${on ? 'outline-2 outline-offset-2 outline-st-working' : ''}`;
  const body = (
    <>
      <Icon aria-hidden className={`size-4 shrink-0 ${node.bad ? 'text-st-stuck' : node.key === 'byhand' ? 'text-dim' : cls}`} />
      <span className={`min-w-0 flex-1 truncate text-[13px] font-semibold ${node.bad ? 'text-st-stuck' : ''}`}>{node.title}</span>
      {now ? <span className={`shrink-0 text-xs ${now.cls}`}>{now.text}</span> : count ? <span className="shrink-0 text-xs text-dim/70">{count}</span> : null}
      {mark && <Mark mark={mark} />}
    </>
  );
  if (!members.length) return <div style={place} className={box}>{body}</div>;
  return (
    <button type="button" style={place} onClick={() => onSelect(node.key === 'yours' || node.key === 'revert' ? node.ids[0] : opens(members, selected))} aria-pressed={on} title={`Done by ${who}`} className={`${box} hover:border-dim ${FOCUS}`}>
      {body}
    </button>
  );
}

function Drawing({ graph, scale, ...box }: { graph: Layout; scale: number } & Omit<BoxProps, 'node'>) {
  const { frame } = graph;
  return (
    <div style={{ width: graph.width * scale, height: graph.height * scale }} className="mx-auto">
      <div style={{ width: graph.width, height: graph.height, transform: `scale(${scale})` }} className="relative origin-top-left">
        {frame && (
          <div style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }} className="absolute rounded-xl border border-dashed border-dim/40">
            <span className="absolute left-4 top-3 text-xs font-semibold text-dim">{frame.title}</span>
          </div>
        )}
        <svg aria-hidden width={graph.width} height={graph.height} className="absolute inset-0 overflow-visible">
          {graph.edges.map((e) => (
            <Line key={e.key} e={e} />
          ))}
          {graph.labels.map((l) => (
            // The halo in the canvas colour keeps the words readable where they sit on a line.
            <text key={`${l.text}-${l.x}-${l.y}`} x={l.x} y={l.y} dy="0.35em" textAnchor={l.anchor} fill={TEXT[l.tone]} stroke="var(--bg)" strokeWidth={6} paintOrder="stroke" className="text-[11.5px] font-medium">
              {l.text}
            </text>
          ))}
        </svg>
        {graph.nodes.map((n) => (
          <Box key={n.key} node={n} {...box} />
        ))}
      </div>
    </div>
  );
}

export function WorkflowGraph({
  view,
  mode,
  limits,
  selected,
  onSelect,
  legend,
  preview,
  diff,
}: {
  view: PipelineView;
  mode: WorkflowViewMode;
  limits: LoopLimits;
  selected: PipelineStageId;
  onSelect(id: PipelineStageId): void;
  /** Drawn in the canvas's top-left corner. */
  legend?: ReactNode;
  /** The graph shows unsaved workflow changes. */
  preview?: boolean;
  /** While previewing: how the steps differ from the saved workflow. */
  diff?: ReturnType<typeof stepDiff> | null;
}) {
  const markOf = (id: PipelineStageId): StepMark | undefined => (diff?.added.has(id) ? 'new' : diff?.changed.has(id) ? 'changed' : undefined);
  const canvas = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(900);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => entry.contentRect.width > 0 && setRoom(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const graph = useMemo(() => layoutWorkflow(view, mode, limits, room), [view, mode, limits.fixRounds, limits.ciFixRounds, room]); // eslint-disable-line react-hooks/exhaustive-deps
  const scale = Math.min(1, Math.max(MIN_SCALE, room / graph.width));
  const stages = new Map(view.stages.map((s) => [s.id, s]));
  const review = graph.nodes.some((n) => n.key === 'yours');

  return (
    <>
      <div className={`hidden min-w-0 flex-col rounded-xl border bg-bg md:flex xl:flex-1 ${preview ? 'border-dashed border-st-needs/60' : 'border-line'}`} role="group" aria-label="Workflow steps">
        <div className="flex flex-wrap items-start justify-between gap-2 p-3 pb-0">
          {legend}
          {preview && (
            <div role="status" className="ml-auto flex flex-wrap items-center justify-end gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-st-needs/60 bg-panel px-2.5 py-1 font-medium text-st-needs">
                <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-st-needs motion-reduce:animate-none" />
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
                    <span key={r.id} className="rounded border border-st-stuck/40 px-1 text-st-stuck line-through decoration-st-stuck/60">
                      {r.title}
                    </span>
                  ))}
                </span>
              )}
            </div>
          )}
        </div>
        <div ref={canvas} className="min-w-0 flex-1 overflow-x-auto py-2">
          <Drawing graph={graph} scale={scale} stages={stages} selected={selected} onSelect={onSelect} markOf={markOf} review={review} />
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
