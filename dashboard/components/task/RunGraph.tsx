'use client';

// A task's run drawn top to bottom as the workflow it follows: what is done, where it is now,
// and the steps still ahead, faded.

import { Check, Loader, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { StageId } from '@api/types.ts';
import { durationText } from '../../lib/format';
import type { Stage, StageState } from '../../lib/pipeline';
import { stageLabel } from '../../lib/pipeline';

const ICON: Record<StageState, string> = {
  done: 'bg-st-done text-on-accent',
  now: 'bg-st-working text-on-accent',
  needs: 'bg-amber text-on-accent',
  stuck: 'bg-st-stuck text-on-accent',
  skipped: 'border-2 border-dashed border-st-idle',
  todo: 'bg-raise',
};
const CARD: Record<StageState, string> = {
  done: 'border-line bg-panel',
  now: 'border-st-working/70 bg-panel ring-2 ring-st-working/20',
  needs: 'border-amber bg-amber/10 ring-2 ring-amber/25',
  stuck: 'border-st-stuck bg-st-stuck/10 ring-2 ring-st-stuck/20',
  skipped: 'border-dashed border-line bg-panel/60 opacity-60',
  todo: 'border-dashed border-line bg-panel/60 opacity-60',
};
const SUB: Record<StageState, string> = { done: 'text-dim', now: 'text-st-working', needs: 'font-medium text-st-needs', stuck: 'font-medium text-st-stuck', skipped: 'text-dim', todo: 'text-dim' };

function Icon({ state }: { state: StageState }) {
  return (
    <span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-full ${ICON[state]}`}>
      {state === 'done' && <Check className="size-4" strokeWidth={3} />}
      {state === 'needs' && <span className="text-sm font-bold">!</span>}
      {state === 'stuck' && <X className="size-4" strokeWidth={3} />}
      {state === 'now' && <Loader className="size-4 motion-safe:animate-spin" />}
    </span>
  );
}

export function RunGraph({ stages, times = {}, extra = {} }: { stages: Stage[]; times?: Partial<Record<StageId, number>>; /** A line under a step's card, e.g. what its agent is doing now. */ extra?: Partial<Record<StageId, ReactNode>> }) {
  return (
    <ol aria-label="Workflow run" className="mx-auto flex w-full max-w-sm flex-col items-stretch">
      {stages.map((s, i) => {
        const current = s.state === 'now' || s.state === 'needs' || s.state === 'stuck';
        const nextDone = stages[i + 1] && stages[i + 1].state !== 'todo' && stages[i + 1].state !== 'skipped';
        return (
          <li key={s.id} aria-current={current ? 'step' : undefined} className="flex flex-col items-center">
            <div className={`flex w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-2.5 shadow-[0_1px_2px_rgb(0_0_0/0.05)] ${CARD[s.state]}`}>
              <Icon state={s.state} />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="font-semibold text-ink">{s.title}</span>
                <span className={`truncate text-sm ${SUB[s.state]}`}>{stageLabel(s)}</span>
              </div>
              {times[s.id] !== undefined && (
                <span className="mono shrink-0 text-sm text-dim" title={current ? 'Time so far in this step' : 'Time spent in this step'}>
                  <span className="sr-only">{current ? 'so far ' : 'took '}</span>
                  {durationText(times[s.id]!)}
                </span>
              )}
              {extra[s.id]}
            </div>
            {i < stages.length - 1 && <span aria-hidden className={`h-4 w-0.5 ${nextDone ? 'bg-st-done' : 'border-l-2 border-dashed border-st-idle'}`} />}
          </li>
        );
      })}
    </ol>
  );
}
