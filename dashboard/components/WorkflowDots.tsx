'use client';

// One task's run through the workflow as a row of joined dots: done, now, waiting for you,
// stuck, skipped or not yet. The words are in the label and the tooltip, never colour alone.

import { Check } from 'lucide-react';
import type { Stage, StageState } from '../lib/pipeline';
import { STATE_WORDS } from '../lib/pipeline';
import { pipelineSummary } from './PipelineBar';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';

const DOT: Record<StageState, string> = {
  done: 'border-st-done bg-st-done text-on-accent',
  now: 'border-st-working bg-st-working/15 sf-pulse',
  needs: 'border-st-needs bg-st-needs',
  stuck: 'border-st-stuck bg-st-stuck',
  skipped: 'border-dashed border-st-idle bg-transparent',
  todo: 'border-line bg-panel',
};
const LINE: Record<StageState, string> = { done: 'bg-st-done', now: 'bg-line', needs: 'bg-line', stuck: 'bg-line', skipped: 'bg-line', todo: 'bg-line' };

export function WorkflowDots({ stages, size = 'md' }: { stages: Stage[]; size?: 'sm' | 'md' }) {
  const d = size === 'sm' ? 'size-3' : 'size-3.5';
  const gap = size === 'sm' ? 'w-1.5' : 'w-2.5';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={`Workflow: ${pipelineSummary(stages)}`} className="inline-flex shrink-0 items-center">
          {stages.map((s, i) => (
            <span key={s.id} aria-hidden className="flex items-center">
              {i > 0 && <span className={`h-0.5 ${gap} ${LINE[stages[i - 1].state]}`} />}
              <span className={`grid ${d} place-items-center rounded-full border-2 ${DOT[s.state]}`}>
                {s.state === 'done' && <Check className="size-2" strokeWidth={4} />}
              </span>
            </span>
          ))}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <ul className="space-y-0.5 text-xs">
          {stages.map((s) => (
            <li key={s.id}>
              {s.title}: {STATE_WORDS[s.state]}
              {s.fact && s.fact !== 'stuck' ? `, ${s.fact}` : ''}
            </li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}
