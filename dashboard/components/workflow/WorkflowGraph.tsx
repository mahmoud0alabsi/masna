'use client';

// The workflow drawn as a graph (React Flow, read-only). Phones get the same steps as a list.

import '@xyflow/react/dist/style.css';
import { Handle, MarkerType, Panel, Position, ReactFlow, useReactFlow, useViewport, type Edge, type Node, type NodeProps, type NodeTypes } from '@xyflow/react';
import { Maximize, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useMemo, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import type { PipelineStageId, PipelineView } from '@api/types.ts';
import { layoutWorkflow, WF, type stepDiff, type StepNode } from '../../lib/workflowGraph';
import { StepNodeCard, type StepMark } from './StepNodeCard';

/** Fits the graph again whenever its box changes size, as when the side panel is resized or hidden. */
const FIT = { padding: 0.03, maxZoom: 1, duration: 200 } as const;
const BTN = 'grid size-8 place-items-center text-dim hover:bg-raise hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal disabled:opacity-40';

/** Zoom in, zoom out and fit, with the zoom level between them. */
function ZoomControls() {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const { zoom } = useViewport();
  return (
    <Panel position="bottom-right" className="!m-3">
      <div role="toolbar" aria-label="Zoom" className="flex items-center overflow-hidden rounded-lg border border-line bg-panel shadow-sm">
        <button type="button" className={BTN} onClick={() => void zoomOut({ duration: 150 })} disabled={zoom <= MIN_ZOOM + 0.01} aria-label="Zoom out" title="Zoom out">
          <ZoomOut aria-hidden className="size-4" />
        </button>
        <span className="w-12 text-center text-xs text-dim mono" aria-live="polite">{Math.round(zoom * 100)}%</span>
        <button type="button" className={BTN} onClick={() => void zoomIn({ duration: 150 })} disabled={zoom >= MAX_ZOOM - 0.01} aria-label="Zoom in" title="Zoom in">
          <ZoomIn aria-hidden className="size-4" />
        </button>
        <span aria-hidden className="h-5 w-px bg-line" />
        <button type="button" className={BTN} onClick={() => void fitView(FIT)} aria-label="Fit to view" title="Fit to view">
          <Maximize aria-hidden className="size-4" />
        </button>
      </div>
    </Panel>
  );
}

// React Flow turns off pointer events on nodes with no click handler, and the pane takes drags
// now, so the step buttons would sit under it. The buttons do the selecting.
const KEEP_CLICKABLE = () => {};

const MIN_ZOOM = 0.3;
const MAX_ZOOM = 2;

/** Fits the graph to its box when the box resizes, and when the graph's shape changes (`shape`). */
function RefitOnResize({ box, shape }: { box: RefObject<HTMLDivElement | null>; shape: string }) {
  const { fitView } = useReactFlow();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    // Wait a frame so React Flow has measured the new nodes.
    const frame = requestAnimationFrame(() => void fitView({ padding: 0.03, maxZoom: 1, duration: 200 }));
    return () => cancelAnimationFrame(frame);
  }, [shape, fitView]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => void fitView({ padding: 0.03, maxZoom: 1 }));
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [box, fitView]);
  return null;
}

type Data = { node: StepNode; selected: boolean; onSelect(id: PipelineStageId): void; note?: string; mark?: StepMark };

const HANDLE = '!size-1.5 !min-w-0 !border-0 !bg-transparent';

function StepFlowNode({ data }: NodeProps<Node<Data>>) {
  const { node, selected, onSelect, note, mark } = data;
  return (
    <div style={{ width: WF.nodeW, height: WF.nodeH }}>
      <Handle type="target" position={Position.Left} className={HANDLE} />
      <Handle type="target" position={Position.Top} id="t" className={HANDLE} />
      <StepNodeCard node={node} note={note} mark={mark} selected={selected} onSelect={node.stage ? () => onSelect(node.stage!.id) : undefined} />
      <Handle type="source" position={Position.Right} className={HANDLE} />
      <Handle type="source" position={Position.Bottom} id="b" className={HANDLE} />
    </div>
  );
}

/** A dashed box behind a row of steps, with its name. */
function BandNode({ data }: NodeProps<Node<{ label: string; w: number; h: number; bottom: boolean }>>) {
  return (
    <div style={{ width: data.w, height: data.h }} className="rounded-xl border border-dashed border-line">
      <span className={`absolute left-3 text-xs font-medium text-dim ${data.bottom ? 'bottom-2' : 'top-2'}`}>{data.label}</span>
    </div>
  );
}

const nodeTypes: NodeTypes = { step: StepFlowNode, band: BandNode };
const PAD = { x: 14, label: 30, edge: 12 };

export function WorkflowGraph({
  view,
  selected,
  onSelect,
  legend,
  preview,
  diff,
}: {
  view: PipelineView;
  selected: PipelineStageId;
  onSelect(id: PipelineStageId): void;
  /** Drawn in the canvas's top-left corner. */
  legend?: ReactNode;
  /** The graph shows unsaved workflow changes. */
  preview?: boolean;
  /** While previewing: how the steps differ from the saved workflow. */
  diff?: ReturnType<typeof stepDiff> | null;
}) {
  const markOf = (id: string): StepMark | undefined => (diff?.added.has(id as PipelineStageId) ? 'new' : diff?.changed.has(id as PipelineStageId) ? 'changed' : undefined);
  const box = useRef<HTMLDivElement>(null);
  const graph = useMemo(() => layoutWorkflow(view), [view]);
  // The edge from your own PRs is too short for a label, so its words go on the node instead.
  const byhand = graph.edges.find((e) => e.from === 'byhand')?.label;
  const note = byhand === 'every PR' ? 'every PR on the repository' : 'yours, opened on GitHub';
  const cols = Math.max(...graph.nodes.map((n) => n.x)) / WF.colW + 1;
  const rows = Math.max(...graph.nodes.map((n) => n.y)) / WF.rowH + 1;
  const width = (cols - 1) * WF.colW + WF.nodeW + PAD.x * 2;
  const height = (rows - 1) * WF.rowH + WF.nodeH + (PAD.label + PAD.edge) * 2;
  // The task band names itself above its steps, the PR band below, so the PR edge crossing between them stays clear.
  const band = (id: string, label: string, from: number, to: number, bottom: boolean): Node => ({
    id,
    type: 'band',
    position: { x: -PAD.x, y: from * WF.rowH - (bottom ? PAD.edge : PAD.label) },
    data: { label, bottom, w: width, h: (to - from) * WF.rowH + WF.nodeH + PAD.label + PAD.edge },
    draggable: false,
    selectable: false,
    focusable: false,
    zIndex: -1,
  });
  const hasTasks = graph.nodes.some((n) => n.stage?.path === 'task');
  const bands = [...(hasTasks ? [band('band-task', 'Tasks the factory builds', 0, rows - 2, false)] : []), band('band-pr', view.prs === 'all' ? 'Every pull request on the repository' : 'Every pull request the gate sees', rows - 1, rows - 1, true)];
  const nodes: Node[] = [...bands, ...graph.nodes.map((n) => ({
    id: n.id,
    type: 'step',
    position: { x: n.x, y: n.y },
    data: { node: n, selected: n.id === selected, onSelect, note: n.id === 'byhand' ? note : undefined, mark: markOf(n.id) },
    draggable: false,
    selectable: false,
    focusable: false,
  }))];
  const edges: Edge[] = graph.edges.map((e) => ({
    id: e.id,
    source: e.from,
    target: e.to,
    sourceHandle: e.wrap ? 'b' : undefined,
    targetHandle: e.wrap ? 't' : undefined,
    type: e.wrap ? 'smoothstep' : 'straight',
    style: { stroke: 'var(--st-idle)', strokeWidth: 1.5, strokeDasharray: e.dashed ? '4 4' : undefined },
    markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--st-idle)', width: 14, height: 14 },
  }));

  return (
    <>
      <div
        ref={box}
        className={`sf-flow hidden w-full max-w-[var(--wf-max)] overflow-hidden rounded-xl border bg-bg/40 [aspect-ratio:var(--wf-ar)] md:block xl:aspect-auto xl:min-h-96 xl:max-w-none xl:flex-1 ${preview ? 'border-st-needs/60 border-dashed' : 'border-line'}`}
        style={{ '--wf-ar': `${width + 24} / ${height + 72}`, '--wf-max': `${width + 24}px` } as CSSProperties}
        role="group"
        aria-label="Workflow steps"
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          onNodeClick={KEEP_CLICKABLE}
          panOnDrag
          zoomOnScroll={false}
          zoomOnPinch
          zoomOnDoubleClick={false}
          preventScrolling={false}
          fitView
          fitViewOptions={{ padding: 0.03, maxZoom: 1 }}
          minZoom={MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          proOptions={{ hideAttribution: true }}
        >
          <RefitOnResize box={box} shape={graph.nodes.map((n) => `${n.id}@${n.x},${n.y}`).join('|')} />
          <ZoomControls />
          {legend && (
            <Panel position="top-left" className="!m-3">
              {legend}
            </Panel>
          )}
          {preview && (
            <Panel position="top-right" className="!m-3">
              <div role="status" className="flex max-w-80 flex-col items-end gap-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-st-needs/60 bg-panel px-2.5 py-1 text-xs font-medium text-st-needs shadow-sm">
                  <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-st-needs motion-reduce:animate-none" />
                  Preview of unsaved changes
                </span>
                {diff && (diff.added.size > 0 || diff.changed.size > 0 || diff.removed.length > 0) && (
                  <div className="flex flex-col gap-1 rounded-lg border border-line bg-panel/95 px-2.5 py-2 text-xs shadow-sm">
                    {diff.added.size > 0 && (
                      <span className="flex items-center gap-1.5">
                        <span aria-hidden className="size-2 rounded-sm bg-st-done" />
                        {diff.added.size} new step{diff.added.size === 1 ? '' : 's'}
                      </span>
                    )}
                    {diff.changed.size > 0 && (
                      <span className="flex items-center gap-1.5">
                        <span aria-hidden className="size-2 rounded-sm border border-dashed border-st-needs" />
                        {diff.changed.size} step{diff.changed.size === 1 ? '' : 's'} run differently
                      </span>
                    )}
                    {diff.removed.length > 0 && (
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
            </Panel>
          )}
          <Panel position="bottom-left" className="!m-3 hidden text-xs text-dim xl:block">
            Drag to move around. Pinch, or hold Ctrl and scroll, to zoom.
          </Panel>
        </ReactFlow>
      </div>
      <ol className="flex flex-col gap-2 md:hidden" aria-label="Workflow steps">
        {graph.nodes
          .filter((n) => n.stage)
          .map((n) => (
            <li key={n.id}>
              <StepNodeCard node={n} mark={markOf(n.id)} selected={n.id === selected} onSelect={() => onSelect(n.stage!.id)} />
            </li>
          ))}
      </ol>
    </>
  );
}
