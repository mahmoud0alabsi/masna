'use client';

// One step of the workflow: who does it, what it does, and what sits there now or its last days.
// Shared by the graph and the phone list.

import type { StepNode, StepTone } from '../../lib/workflowGraph';

export const TONE: Record<StepTone, { label: string; letter: string; dot: string; chip: string }> = {
  you: { label: 'You', letter: 'Y', dot: 'bg-amber', chip: 'text-st-needs' },
  agent: { label: 'Agent', letter: 'A', dot: 'bg-violet', chip: 'text-violet' },
  factory: { label: 'Factory', letter: 'F', dot: 'bg-st-working', chip: 'text-st-working' },
  off: { label: 'Off', letter: '–', dot: 'bg-st-idle', chip: 'text-dim' },
};

/** The step's job in a few words, under its name. */
const SHORT: Record<string, string> = {
  request: 'Dashboard or Linear',
  plan: 'writes a plan',
  approve: 'you sign off',
  build: 'in a container',
  review: 'agent reviewer',
  challenge: 'argues with the review',
  'pr-fixes': 'your review comments',
  'local-ci': 'your CI, before review',
  'ci-fixes': 'when GitHub CI fails',
  'own-pr-review': 'comments on your PR',
  pr: 'pushes the branch',
  gate: 'judges the risk',
  merge: 'squash, as the bot',
  watch: 'after the merge',
};

function status(n: StepNode, note?: string): { text: string; cls: string } {
  if (n.id === 'byhand') return { text: note ?? 'opened on GitHub', cls: 'text-dim' };
  const s = n.stage!;
  if (!s.on) return { text: 'not used here', cls: 'text-dim' };
  if (n.forYou) return { text: `${n.forYou} waiting for you`, cls: 'font-semibold text-st-needs' };
  if (n.stuck) return { text: `${n.stuck} stuck`, cls: 'font-semibold text-st-stuck' };
  if (n.waiting) return { text: `${n.waiting} here now`, cls: 'font-medium text-st-working' };
  return { text: `${s.stats.runs} ${s.stats.label}`, cls: 'text-dim' };
}

/** How a step compares with the saved workflow while a change is previewed. */
export type StepMark = 'new' | 'changed';

export function StepNodeCard({ node, selected, onSelect, note, mark }: { node: StepNode; selected: boolean; onSelect?: () => void; note?: string; mark?: StepMark }) {
  const t = TONE[node.id === 'byhand' ? 'off' : node.tone];
  const st = status(node, note);
  const title = node.id === 'byhand' ? 'Other PRs' : node.stage!.title;
  const sub = node.id === 'byhand' ? 'by hand, bots' : node.stage?.short ?? SHORT[node.id] ?? '';
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-xs font-medium">
        <span aria-hidden className={`grid size-4 place-items-center rounded text-[10px] font-bold text-on-accent ${node.id === 'byhand' ? 'bg-st-idle' : t.dot}`}>
          {node.id === 'byhand' ? 'S' : t.letter}
        </span>
        <span className={t.chip}>{node.id === 'byhand' ? 'Source' : t.label}</span>
        {node.stuck > 0 && node.forYou > 0 && !mark && <span className="ml-auto text-st-stuck">{node.stuck} stuck</span>}
        {mark && (
          <span className={`ml-auto rounded px-1 text-[10px] font-semibold tracking-wide ${mark === 'new' ? 'bg-st-done text-on-accent' : 'bg-st-needs/20 text-st-needs'}`}>
            {mark === 'new' ? 'New' : 'Changed'}
          </span>
        )}
      </span>
      <span className="truncate text-base font-semibold leading-tight text-ink">{title}</span>
      <span className="truncate text-[13px] text-dim">{sub}</span>
      <span className={`truncate text-[13px] ${st.cls}`}>{st.text}</span>
    </>
  );
  const tint = mark === 'new' ? 'border-st-done bg-st-done/10 ring-1 ring-st-done/50' : mark === 'changed' ? 'border-st-needs/70 border-dashed' : node.tone === 'off' || node.id === 'byhand' ? 'border-dashed border-line' : node.forYou ? 'border-amber/70 bg-amber/10' : node.stuck ? 'border-st-stuck/60' : 'border-line';
  const cls = `flex h-full w-full flex-col justify-center gap-0.5 rounded-lg border bg-panel px-3 py-2 text-left shadow-[0_1px_2px_rgb(0_0_0/0.06)] ${tint} ${
    node.tone === 'off' ? 'opacity-60' : ''
  } ${selected ? 'outline-2 outline-offset-2 outline-st-working' : ''}`;
  if (!onSelect) return <div className={cls}>{body}</div>;
  return (
    <button type="button" onClick={onSelect} aria-pressed={selected} className={`${cls} hover:border-dim focus-visible:outline-2 focus-visible:outline-st-working`}>
      {body}
    </button>
  );
}
