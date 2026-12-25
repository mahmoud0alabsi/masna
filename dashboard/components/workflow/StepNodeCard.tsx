'use client';

// One step of the workflow: who does it, what it does, and what sits there now or its last days.
// Used by the phone list; the graph draws its own smaller boxes.

import type { StepNode, StepTone } from '../../lib/workflowGraph';

export const TONE: Record<StepTone, { label: string; dot: string; chip: string }> = {
  you: { label: 'You', dot: 'bg-you', chip: 'text-you' },
  agent: { label: 'Agent', dot: 'bg-agent', chip: 'text-agent' },
  factory: { label: 'Masna', dot: 'bg-masna', chip: 'text-masna' },
  off: { label: 'Off', dot: 'bg-faint', chip: 'text-dim' },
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
  if (n.forYou) return { text: `${n.forYou} waiting for you`, cls: 'font-medium' };
  if (n.stuck) return { text: `${n.stuck} stuck`, cls: 'font-medium text-bad' };
  if (n.waiting) return { text: `${n.waiting} here now`, cls: 'font-medium text-masna' };
  return { text: `${s.stats.runs} ${s.stats.label}`, cls: 'text-faint' };
}

/** How a step compares with the saved workflow while a change is previewed. */
export type StepMark = 'new' | 'changed';

export function StepNodeCard({ node, selected, onSelect, mark }: { node: StepNode; selected: boolean; onSelect(): void; mark?: StepMark }) {
  const t = TONE[node.tone];
  const st = status(node);
  const { id, title, short } = node.stage;
  const sub = short ?? SHORT[id] ?? '';
  // As in the graph: the step that waits for the person is the one solid card.
  const needs = node.forYou > 0 && !mark && node.tone !== 'off';
  const body = (
    <>
      <span className="flex items-center gap-2 text-xs">
        <span aria-hidden className={`size-[7px] shrink-0 rotate-45 rounded-[2px] ${needs ? 'bg-on-accent' : t.dot}`} />
        <span className={needs ? '' : t.chip}>{t.label}</span>
        {node.stuck > 0 && node.forYou > 0 && !mark && <span className="ml-auto font-mono text-[11px]">{node.stuck} stuck</span>}
        {mark && (
          <span className={`ml-auto rounded-full px-1.5 font-mono text-[10.5px] font-medium leading-4 ${mark === 'new' ? 'bg-ok text-on-accent' : 'bg-you-bg text-you'}`}>
            {mark === 'new' ? 'New' : 'Changed'}
          </span>
        )}
      </span>
      <span className="truncate text-[15px] font-medium leading-tight">{title}</span>
      <span className={`truncate text-[13px] ${needs ? 'opacity-80' : 'text-dim'}`}>{sub}</span>
      <span className={`truncate font-mono text-[11px] ${st.cls}`}>{st.text}</span>
    </>
  );
  const tint = needs
    ? 'bg-you text-on-accent'
    : mark === 'new'
      ? 'bg-sunk shadow-[inset_0_0_0_1px_var(--ok)]'
      : mark === 'changed'
        ? 'border border-dashed border-you bg-sunk'
        : node.tone === 'off'
          ? 'border border-dashed border-line-2 bg-panel'
          : node.stuck
            ? 'bg-sunk shadow-[inset_0_0_0_1px_var(--bad)]'
            : 'bg-sunk shadow-[inset_0_0_0_1px_var(--line-2)]';
  const cls = `flex h-full w-full flex-col justify-center gap-0.5 rounded-[10px] px-3 py-2.5 text-left ${tint} ${node.tone === 'off' ? 'opacity-60' : ''} ${selected ? 'outline-[1.5px] outline-offset-2 outline-masna' : ''}`;
  return (
    <button type="button" onClick={onSelect} aria-pressed={selected} className={`${cls} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-masna`}>
      {body}
    </button>
  );
}
