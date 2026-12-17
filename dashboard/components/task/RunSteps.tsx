'use client';

// A task's run, top to bottom: each workflow step with where the task is on it.

import type { Stage, StageState } from '../../lib/pipeline';
import { stageLabel } from '../../lib/pipeline';

const DOT: Record<StageState, string> = {
  done: 'border-st-done bg-st-done',
  now: 'border-st-working bg-st-working/20 sf-pulse',
  needs: 'border-st-needs bg-st-needs',
  stuck: 'border-st-stuck bg-st-stuck',
  skipped: 'border-dashed border-st-idle',
  todo: 'border-line bg-panel',
};
const TEXT: Record<StageState, string> = {
  done: 'text-dim',
  now: 'text-st-working',
  needs: 'font-semibold text-st-needs',
  stuck: 'font-semibold text-st-stuck',
  skipped: 'text-dim',
  todo: 'text-dim',
};

export function RunSteps({ stages }: { stages: Stage[] }) {
  return (
    <ol className="flex flex-col">
      {stages.map((s, i) => {
        const current = s.state === 'now' || s.state === 'needs' || s.state === 'stuck';
        return (
          <li key={s.id} aria-current={current ? 'step' : undefined} className="relative flex gap-3 pb-4 last:pb-0">
            {i < stages.length - 1 && <span aria-hidden className={`absolute top-4 left-[7px] h-[calc(100%-12px)] w-0.5 ${s.state === 'done' ? 'bg-st-done' : 'bg-line'}`} />}
            <span aria-hidden className={`relative mt-0.5 size-4 shrink-0 rounded-full border-2 ${DOT[s.state]}`} />
            <span className={`flex min-w-0 flex-col rounded-md ${current ? '-mx-2 -my-1 bg-raise px-2 py-1' : ''}`}>
              <span className={`text-sm ${current ? 'font-semibold text-ink' : s.state === 'todo' ? 'text-dim' : 'text-ink'}`}>{s.title}</span>
              <span className={`truncate text-xs ${TEXT[s.state]}`}>{stageLabel(s)}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
