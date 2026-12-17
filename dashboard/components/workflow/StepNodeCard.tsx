'use client';

// One step of the workflow: who does it, what sits there, and its last 30 days in a line.
// Shared by the graph and the phone list.

import type { StepNode, StepTone } from '../../lib/workflowGraph';

export const TONE: Record<StepTone, { label: string; dot: string; chip: string }> = {
  you: { label: 'You', dot: 'bg-st-needs', chip: 'text-st-needs' },
  agent: { label: 'Agent', dot: 'bg-violet', chip: 'text-violet' },
  factory: { label: 'Factory', dot: 'bg-st-working', chip: 'text-st-working' },
  off: { label: 'Off', dot: 'bg-st-idle', chip: 'text-dim' },
};

function status(n: StepNode, note?: string): { text: string; cls: string } {
  if (n.id === 'byhand') return { text: note ?? 'opened on GitHub', cls: 'text-dim' };
  const s = n.stage!;
  if (!s.on) return { text: 'not used here', cls: 'text-dim' };
  if (n.forYou) return { text: `${n.forYou} waiting for you`, cls: 'font-semibold text-st-needs' };
  if (n.stuck) return { text: `${n.stuck} stuck`, cls: 'font-semibold text-st-stuck' };
  if (n.waiting) return { text: `${n.waiting} here now`, cls: 'text-st-working' };
  return { text: `${s.stats.runs} ${s.stats.label}`, cls: 'text-dim' };
}

export function StepNodeCard({ node, selected, onSelect, note }: { node: StepNode; selected: boolean; onSelect?: () => void; note?: string }) {
  const t = TONE[node.tone];
  const st = status(node, note);
  const title = node.id === 'byhand' ? 'PRs you open' : node.stage!.title;
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-xs">
        <span aria-hidden className={`size-2 rounded-full ${t.dot}`} />
        <span className={t.chip}>{t.label}</span>
        {node.stuck > 0 && node.forYou > 0 && <span className="ml-auto text-st-stuck">{node.stuck} stuck</span>}
      </span>
      <span className="truncate text-[15px] font-semibold text-ink">{title}</span>
      <span className={`truncate text-xs ${st.cls}`}>{st.text}</span>
    </>
  );
  const cls = `flex h-full w-full flex-col justify-center gap-1 rounded-lg border bg-panel px-3 py-2 text-left shadow-[0_1px_0_var(--line)] ${
    node.tone === 'off' ? 'border-dashed border-line opacity-60' : node.forYou ? 'border-st-needs/60' : node.stuck ? 'border-st-stuck/60' : 'border-line'
  } ${selected ? 'outline-2 outline-offset-2 outline-teal' : ''}`;
  if (!onSelect) return <div className={cls}>{body}</div>;
  return (
    <button type="button" onClick={onSelect} aria-pressed={selected} className={`${cls} hover:bg-raise focus-visible:outline-2 focus-visible:outline-teal`}>
      {body}
    </button>
  );
}
