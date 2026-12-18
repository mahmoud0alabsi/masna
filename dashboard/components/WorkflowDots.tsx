'use client';

// One task's run through the workflow as a row of joined dots: done, now, waiting for you,
// stuck, skipped or not yet. The words are in the label and the tooltip, never colour alone.

import { Check } from 'lucide-react';
import type { Stage, StageState } from '../lib/pipeline';
import { STATE_WORDS } from '../lib/pipeline';
import { pipelineSummary } from './PipelineBar';
import { HoverCard, HoverCardContent, HoverCardTrigger } from './ui/hover-card';

const DOT: Record<StageState, string> = {
  done: 'border-st-done bg-st-done text-on-accent',
  now: 'border-st-working bg-st-working/15 sf-pulse',
  needs: 'border-st-needs bg-st-needs',
  stuck: 'border-st-stuck bg-st-stuck',
  skipped: 'border-dashed border-st-idle bg-transparent',
  todo: 'border-line bg-panel',
};
const LINE: Record<StageState, string> = { done: 'bg-st-done', now: 'bg-line', needs: 'bg-line', stuck: 'bg-line', skipped: 'bg-line', todo: 'bg-line' };

const WORD_TONE: Record<StageState, string> = {
  done: 'text-st-done',
  now: 'text-st-working',
  needs: 'text-st-needs',
  stuck: 'text-st-stuck',
  skipped: 'text-dim',
  todo: 'text-dim',
};

/** The card on hover: where the task is, then every step with its state and what it is set to do. */
function StepsCard({ stages }: { stages: Stage[] }) {
  const at = stages.findIndex((s) => s.state === 'now' || s.state === 'needs' || s.state === 'stuck');
  const done = stages.filter((s) => s.state === 'done').length;
  const head =
    at >= 0
      ? { text: `${{ now: 'Now at', needs: 'Waiting for you at', stuck: 'Stuck at' }[stages[at].state as 'now' | 'needs' | 'stuck']} ${stages[at].title}`, tone: WORD_TONE[stages[at].state] }
      : done === stages.length
        ? { text: 'Every step done', tone: 'text-st-done' }
        : { text: 'Finished', tone: 'text-ink' };
  return (
    <div className="w-80">
      <div className="flex items-baseline justify-between gap-3 px-4 pb-2.5 pt-3">
        <span className={`text-sm font-semibold ${head.tone}`}>{head.text}</span>
        <span className="shrink-0 text-xs text-dim">
          {done} of {stages.length} steps done
        </span>
      </div>
      <ol className="border-t border-line px-4 py-2">
        {stages.map((s, i) => {
          const fact = s.fact && s.fact !== 'stuck' ? s.fact : '';
          return (
            <li key={s.id} className={`relative flex gap-2.5 py-1 ${i === at ? '-mx-2 rounded-md bg-raise px-2' : ''}`}>
              {i < stages.length - 1 && <span aria-hidden className={`absolute left-[5px] top-[1.15rem] h-[calc(100%-0.6rem)] w-0.5 ${i === at ? 'left-[13px]' : ''} ${s.state === 'done' ? 'bg-st-done/60' : 'bg-line'}`} />}
              <span aria-hidden className={`relative mt-[3px] grid size-3 shrink-0 place-items-center rounded-full border-2 ${DOT[s.state]}`}>
                {s.state === 'done' && <Check className="size-2" strokeWidth={4} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block text-sm leading-tight ${s.state === 'todo' || s.state === 'skipped' ? 'text-dim' : 'text-ink'} ${i === at ? 'font-semibold' : ''}`}>{s.title}</span>
                {fact && <span className="block truncate text-xs text-dim">{fact}</span>}
              </span>
              <span className={`shrink-0 text-xs leading-tight ${WORD_TONE[s.state]} ${s.state === 'todo' ? 'opacity-70' : 'font-medium'}`}>{STATE_WORDS[s.state]}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function WorkflowDots({ stages, size = 'md' }: { stages: Stage[]; size?: 'sm' | 'md' }) {
  const d = size === 'sm' ? 'size-3' : 'size-3.5';
  const gap = size === 'sm' ? 'w-1.5' : 'w-2.5';
  return (
    <HoverCard openDelay={200}>
      <HoverCardTrigger asChild>
        <span role="img" tabIndex={0} aria-label={`Workflow: ${pipelineSummary(stages)}`} className="inline-flex shrink-0 items-center rounded focus-visible:outline-2 focus-visible:outline-teal">
          {stages.map((s, i) => (
            <span key={s.id} aria-hidden className="flex items-center">
              {i > 0 && <span className={`h-0.5 ${gap} ${LINE[stages[i - 1].state]}`} />}
              <span className={`grid ${d} place-items-center rounded-full border-2 ${DOT[s.state]}`}>
                {s.state === 'done' && <Check className="size-2" strokeWidth={4} />}
              </span>
            </span>
          ))}
        </span>
      </HoverCardTrigger>
      <HoverCardContent align="start" side="bottom">
        <StepsCard stages={stages} />
      </HoverCardContent>
    </HoverCard>
  );
}
