'use client';

// The workflow drawn as a graph (React Flow, read-only). Phones get the same steps as a list.

import '@xyflow/react/dist/style.css';
import { Handle, MarkerType, Position, ReactFlow, type Edge, type Node, type NodeProps, type NodeTypes } from '@xyflow/react';
import { useMemo } from 'react';
import type { PipelineStageId, PipelineView } from '@api/types.ts';
import { layoutWorkflow, WF, type StepNode } from '../../lib/workflowGraph';
import { StepNodeCard } from './StepNodeCard';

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

const nodeTypes: NodeTypes = { step: StepFlowNode };

export function WorkflowGraph({ view, selected, onSelect }: { view: PipelineView; selected: PipelineStageId; onSelect(id: PipelineStageId): void }) {
  const graph = useMemo(() => layoutWorkflow(view), [view]);
  // The edge from your own PRs is too short for a label, so its words go on the node instead.
  const byhand = graph.edges.find((e) => e.from === 'byhand')?.label;
  const note = byhand === 'every PR' ? 'every PR on the repository' : 'yours, opened on GitHub';
  const nodes: Node<Data>[] = graph.nodes.map((n) => ({
    id: n.id,
    type: 'step',
    position: { x: n.x, y: n.y },
    data: { node: n, selected: n.id === selected, onSelect, note: n.id === 'byhand' ? note : undefined },
    draggable: false,
    selectable: false,
    focusable: false,
  }));
  const edges: Edge[] = graph.edges.map((e) => ({
    id: e.id,
    source: e.from,
    target: e.to,
    sourceHandle: e.wrap ? 'b' : undefined,
    targetHandle: e.wrap ? 't' : undefined,
    type: e.wrap ? 'smoothstep' : 'straight',
    style: { stroke: 'var(--dim)', strokeWidth: 1.25, strokeDasharray: e.dashed ? '4 4' : undefined },
    markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--dim)', width: 14, height: 14 },
  }));
  const cols = Math.max(...graph.nodes.map((n) => n.x)) / WF.colW + 1;
  const rows = Math.max(...graph.nodes.map((n) => n.y)) / WF.rowH + 1;

  return (
    <>
      <div
        className="sf-flow hidden w-full md:block"
        style={{ height: (rows - 1) * WF.rowH + WF.nodeH + 40, maxWidth: cols * WF.colW + 80 }}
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
          fitViewOptions={{ padding: 0.06, maxZoom: 1 }}
          minZoom={0.4}
          maxZoom={1}
          proOptions={{ hideAttribution: true }}
        />
      </div>
      <ol className="flex flex-col gap-2 md:hidden" aria-label="Workflow steps">
        {graph.nodes
          .filter((n) => n.stage)
          .map((n) => (
            <li key={n.id} style={{ height: WF.nodeH - 16 }}>
              <StepNodeCard node={n} selected={n.id === selected} onSelect={() => onSelect(n.stage!.id)} />
            </li>
          ))}
      </ol>
    </>
  );
}
