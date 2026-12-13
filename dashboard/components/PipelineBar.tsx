'use client';
import type { Stage, StageState } from '../lib/pipeline';
import { stageTone } from '../lib/pipeline';
import { StatusLight } from './StatusLight';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';

const WORD: Record<StageState, string> = { done: 'done', now: 'now', needs: 'needs you', stuck: 'stuck', skipped: 'skipped', todo: 'not yet' };
const SEG: Record<StageState, string> = {
  done: 'bg-st-done',
  now: 'bg-st-working',
  needs: 'bg-st-needs',
  stuck: 'bg-st-stuck',
  skipped: 'border border-dashed border-st-idle bg-transparent',
  todo: 'bg-st-idle/40',
};

/** "Build now, 3 of 8 done": the bar's state in words, for screen readers and the mini bar's label. */
export function pipelineSummary(stages: Stage[]): string {
  const at = stages.find((s) => s.state === 'now' || s.state === 'needs' || s.state === 'stuck');
  const done = stages.filter((s) => s.state === 'done').length;
  return `${at ? `${at.title} ${WORD[at.state]}, ` : ''}${done} of ${stages.length} done`;
}

function Full({ stages }: { stages: Stage[] }) {
  return (
    <ol aria-label="Pipeline" className="grid grid-cols-4 gap-y-4 sm:grid-cols-8">
      {stages.map((s, i) => {
        const next = stages[i + 1];
        const solid = s.state === 'done' && next && next.state !== 'todo' && next.state !== 'skipped';
        return (
          <li key={s.id} className="flex min-w-0 flex-col gap-1.5">
            <div className="flex items-center">
              <span aria-hidden className={`size-3 shrink-0 rounded-full ${SEG[s.state]} ${s.state === 'now' ? 'sf-pulse' : ''}`} />
              {next ? (
                <span
                  aria-hidden
                  className={`mx-1.5 h-0 flex-1 border-t ${solid ? 'border-solid border-st-done' : 'border-dashed border-line'} ${i === 3 ? 'max-sm:invisible' : ''}`}
                />
              ) : null}
            </div>
            <span className={`pr-2 text-xs font-medium ${s.state === 'todo' || s.state === 'skipped' ? 'text-dim' : 'text-ink'}`}>
              {s.title}
              <span className="sr-only">: {WORD[s.state]}</span>
            </span>
            <span className="mono truncate pr-2 text-[11px] text-dim" title={s.fact || undefined}>
              {s.fact || (s.state === 'skipped' ? 'skipped' : ' ')}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Mini({ stages }: { stages: Stage[] }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={`Pipeline: ${pipelineSummary(stages)}`} className="inline-flex shrink-0 items-center gap-0.5">
          {stages.map((s) => (
            <span key={s.id} aria-hidden className={`h-1.5 w-3.5 rounded-[2px] ${SEG[s.state]}`} />
          ))}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <ul className="mono space-y-0.5 text-[11px]">
          {stages.map((s) => (
            <li key={s.id}>
              {s.title}: {WORD[s.state]}
              {s.fact && s.fact !== 'stuck' ? ` · ${s.fact}` : ''}
            </li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}

/** The eight stages, in full on the task page or as a strip of segments on a list row. */
export function PipelineBar({ stages, size }: { stages: Stage[]; size: 'full' | 'mini' }) {
  return size === 'full' ? <Full stages={stages} /> : <Mini stages={stages} />;
}

const LEGEND: StageState[] = ['done', 'now', 'needs', 'stuck', 'skipped', 'todo'];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What each light on the bar means. */
export function PipelineLegend() {
  return (
    <ul aria-label="Legend" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-dim">
      {LEGEND.map((s) =>
        s === 'skipped' ? (
          <li key={s} className="inline-flex items-center gap-2">
            <span aria-hidden className="size-2 rounded-full border border-dashed border-st-idle" />
            Skipped
          </li>
        ) : (
          <li key={s}>
            <StatusLight tone={stageTone(s)} label={cap(WORD[s])} />
          </li>
        ),
      )}
    </ul>
  );
}
