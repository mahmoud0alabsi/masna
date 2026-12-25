'use client';

// One step of the workflow: who does it, what it does, and what sits there now or its last days.
// Used by the phone list; the graph draws its own smaller boxes.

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
  tests: 'your test command',
  'write-tests': 'before any code changes',
  visual: 'screenshots of the change',
  review: 'agent reviewer',
  specialists: 'one kind of problem each',
  fix: 'what the checks found',
  conflicts: 'merges the default branch in',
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

function status(n: StepNode): { text: string; cls: string } {
  const s = n.stage;
  if (!s.on) return { text: 'not used here', cls: 'text-dim' };
  if (n.forYou) return { text: `${n.forYou} waiting for you`, cls: 'font-semibold text-st-needs' };
  if (n.stuck) return { text: `${n.stuck} stuck`, cls: 'font-semibold text-st-stuck' };
  if (n.waiting) return { text: `${n.waiting} here now`, cls: 'font-medium text-st-working' };
  return { text: `${s.stats.runs} ${s.stats.label}`, cls: 'text-dim' };
}

/** How a step compares with the saved workflow while a change is previewed. */
export type StepMark = 'new' | 'changed';

export function StepNodeCard({ node, selected, onSelect, mark }: { node: StepNode; selected: boolean; onSelect(): void; mark?: StepMark }) {
  const t = TONE[node.tone];
  const st = status(node);
  const { id, title, short } = node.stage;
  const sub = short ?? SHORT[id] ?? '';
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-xs font-medium">
        <span aria-hidden className={`grid size-4 place-items-center rounded text-[10px] font-bold text-on-accent ${t.dot}`}>
          {t.letter}
        </span>
        <span className={t.chip}>{t.label}</span>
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
  const tint = mark === 'new' ? 'border-st-done bg-st-done/10 ring-1 ring-st-done/50' : mark === 'changed' ? 'border-st-needs/70 border-dashed' : node.tone === 'off' ? 'border-dashed border-line' : node.forYou ? 'border-amber/70 bg-amber/10' : node.stuck ? 'border-st-stuck/60' : 'border-line';
  const cls = `flex h-full w-full flex-col justify-center gap-0.5 rounded-lg border bg-panel px-3 py-2 text-left shadow-[0_1px_2px_rgb(0_0_0/0.06)] ${tint} ${
    node.tone === 'off' ? 'opacity-60' : ''
  } ${selected ? 'outline-2 outline-offset-2 outline-st-working' : ''}`;
  return (
    <button type="button" onClick={onSelect} aria-pressed={selected} className={`${cls} hover:border-dim focus-visible:outline-2 focus-visible:outline-st-working`}>
      {body}
    </button>
  );
}
