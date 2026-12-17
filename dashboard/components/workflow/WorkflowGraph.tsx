'use client';

// The workflow drawn as a graph (React Flow, read-only). Phones get the same steps as a list.

import '@xyflow/react/dist/style.css';
import { Handle, MarkerType, Position, ReactFlow, useReactFlow, type Edge, type Node, type NodeProps, type NodeTypes } from '@xyflow/react';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import type { PipelineStageId, PipelineView } from '@api/types.ts';
import { layoutWorkflow, WF, type StepNode } from '../../lib/workflowGraph';
import { StepNodeCard } from './StepNodeCard';

/** Fits the graph again whenever its box changes size, as when the side panel is resized or hidden. */
function RefitOnResize({ box }: { box: RefObject<HTMLDivElement | null> }) {
  const { fitView } = useReactFlow();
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

type Data = { node: StepNode; selected: boolean; onSelect(id: PipelineStageId): void; note?: string };

const HANDLE = '!size-1.5 !min-w-0 !border-0 !bg-transparent';

function StepFlowNode({ data }: NodeProps<Node<Data>>) {
  const { node, selected, onSelect, note } = data;
  return (
    <div style={{ width: WF.nodeW, height: WF.nodeH }}>
      <Handle type="target" position={Position.Left} className={HANDLE} />
      <Handle type="target" position={Position.Top} id="t" className={HANDLE} />
      <StepNodeCard node={node} note={note} selected={selected} onSelect={node.stage ? () => onSelect(node.stage!.id) : undefined} />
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

export function WorkflowGraph({ view, selected, onSelect }: { view: PipelineView; selected: PipelineStageId; onSelect(id: PipelineStageId): void }) {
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
  const bands = [band('band-task', 'Tasks the factory builds', 0, rows - 2, false), band('band-pr', view.prs === 'all' ? 'Every pull request on the repository' : 'Every pull request the gate sees', rows - 1, rows - 1, true)];
  const nodes: Node[] = [...bands, ...graph.nodes.map((n) => ({
    id: n.id,
    type: 'step',
    position: { x: n.x, y: n.y },
    data: { node: n, selected: n.id === selected, onSelect, note: n.id === 'byhand' ? note : undefined },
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
        className="sf-flow hidden w-full md:block"
        style={{ aspectRatio: `${width + 24} / ${height + 24}`, maxWidth: width + 24 }}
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
          panOnDrag={false}
          zoomOnScroll={false}
          zoomOnPinch={false}
          zoomOnDoubleClick={false}
          preventScrolling={false}
          fitView
          fitViewOptions={{ padding: 0.03, maxZoom: 1 }}
          minZoom={0.4}
          maxZoom={1}
          proOptions={{ hideAttribution: true }}
        >
          <RefitOnResize box={box} />
        </ReactFlow>
      </div>
      <ol className="flex flex-col gap-2 md:hidden" aria-label="Workflow steps">
        {graph.nodes
          .filter((n) => n.stage)
          .map((n) => (
            <li key={n.id}>
              <StepNodeCard node={n} selected={n.id === selected} onSelect={() => onSelect(n.stage!.id)} />
            </li>
          ))}
      </ol>
    </>
  );
}
