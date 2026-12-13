import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';

/** Merges per day for the last 14 days as small bars; a day before the factory watched is an empty outline. */
export function ActivityStrip({ daily, nowMs }: { daily: (number | null)[]; nowMs: number }) {
  const max = Math.max(1, ...daily.map((d) => d ?? 0));
  const day = (i: number) => new Date(nowMs - (daily.length - 1 - i) * 86_400_000).toLocaleDateString([], { month: 'short', day: 'numeric' });
  const label = `Merged per day, last 14 days: ${daily.map((d) => (d === null ? 'not watched' : String(d))).join(', ')}`;
  return (
    <div role="img" aria-label={label} className="flex h-8 items-end gap-[3px]">
      {daily.map((d, i) => (
        <Tooltip key={i}>
          <TooltipTrigger asChild>
            <span
              className={
                d === null
                  ? 'h-2 flex-1 rounded-[2px] border border-dashed border-line'
                  : d === 0
                    ? 'h-[3px] flex-1 rounded-[2px] bg-line'
                    : 'flex-1 rounded-[2px] bg-st-done/80'
              }
              style={d ? { height: `${Math.max(20, (d / max) * 100)}%` } : undefined}
            />
          </TooltipTrigger>
          <TooltipContent side="top" className="mono text-xs">
            {day(i)} · {d === null ? 'Not watched yet' : `${d} merged`}
          </TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}
