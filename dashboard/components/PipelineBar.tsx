'use client';
import type { Stage, StageState } from '../lib/pipeline';
import { stageLabel, STATE_WORDS as WORD } from '../lib/pipeline';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';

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

/** Short mono names, as on the control-room mockup. */
const SHORT: Record<string, string> = { request: 'REQ', plan: 'PLAN', approve: 'APPR', build: 'BUILD', review: 'REVIEW', pr: 'PR', merge: 'MERGE', watch: 'WATCH' };

/** The top bar of each column, by state. */
const BAR: Record<StageState, string> = {
  done: 'border-t-st-done',
  now: 'border-t-st-working',
  needs: 'border-t-st-needs',
  stuck: 'border-t-st-stuck',
  skipped: 'border-t-st-idle/60 border-dashed',
  todo: 'border-t-line',
};

/** The stage name, by state. */
const NAME: Record<StageState, string> = {
  done: 'text-st-done',
  now: 'text-st-working',
  needs: 'text-st-needs',
  stuck: 'text-st-stuck',
  skipped: 'text-dim',
  todo: 'text-dim',
};

function Full({ stages }: { stages: Stage[] }) {
  return (
    <ol aria-label="Pipeline" className="mono grid grid-cols-4 gap-x-1 gap-y-3 sm:grid-cols-8">
      {stages.map((s) => (
        <li key={s.id} className={`flex min-w-0 flex-col gap-0.5 border-t-[3px] pt-1.5 ${BAR[s.state]} ${s.state === 'now' ? 'sf-pulse' : ''}`}>
          <span className={`truncate text-[11px] font-semibold tracking-wide ${NAME[s.state]}`} title={s.title}>
            <span aria-hidden>{SHORT[s.id] ?? s.title.toUpperCase()}</span>
            <span className="sr-only">
              {s.title}
              {s.fact ? `: ${WORD[s.state]}` : ''}
            </span>
          </span>
          <span className={`truncate text-[11px] ${s.state === 'todo' ? 'text-dim/70' : 'text-dim'}`} title={stageLabel(s)}>
            {stageLabel(s)}
          </span>
        </li>
      ))}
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
      {LEGEND.map((s) => (
        <li key={s} className="inline-flex items-center gap-2">
          <span aria-hidden className={`h-0 w-3.5 border-t-[3px] ${BAR[s]}`} />
          {cap(WORD[s])}
        </li>
      ))}
    </ul>
  );
}
