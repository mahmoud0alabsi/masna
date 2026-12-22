'use client';

import { Eye } from 'lucide-react';
import type { TaskDetail } from '@api/types.ts';
import { usd } from '../../lib/format';
import { isAgentStep, ranWith, runMs, runName, runRounds, runTotals } from '../../lib/runs';
import { stepDuration } from '../../lib/timeline';
import { CARD, CardHead, Stat, StatusIcon } from './parts';
import { isAgentRun } from './WatchPanel';

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function RunsTab({ d, now, onWatch }: { d: TaskDetail; now: number; onWatch: (run: number) => void }) {
  const totals = runTotals(d.runs, now);
  const free = d.runs.filter((r) => r.usage?.costUsd === 0).length;
  return (
    <div className="@container flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Agent time" value={stepDuration(totals.agentMs)} detail={plural(totals.agentRuns, 'agent run')} />
        <Stat label="Checks time" value={stepDuration(totals.checkMs)} detail={plural(totals.checkRuns, 'run')} />
        <Stat label="Cost" value={usd(d.costUsd)} detail={free ? `${plural(free, 'run')} free` : 'agent runs'} />
      </div>
      {runRounds(d.runs, d.history).map((g) => (
        <section key={g.title} aria-label={g.title} className={CARD}>
          <CardHead title={g.title} note={clock(g.runs[0].startedAt)} />
          <ul>
            {g.runs.map((r) => {
              const ms = runMs(r, now);
              const mark = r.stopped ? 'stopped' : !r.endedAt ? 'running' : r.ok ? 'done' : 'failed';
              const cost = r.usage?.costUsd;
              return (
                <li key={r.id} className="flex items-start gap-2.5 border-t border-line px-3.5 py-2">
                  <StatusIcon mark={mark} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold">{runName(r)}</p>
                    <p className="text-[11.5px] break-words text-dim">{ranWith(r)}</p>
                    {r.endedAt && !r.ok && !r.stopped && <p className="text-[11.5px] break-words text-st-stuck">{r.summary.slice(0, 140)}</p>}
                  </div>
                  {isAgentStep(r) && isAgentRun(r) && r.runner !== 'opencode' && (
                    <button type="button" onClick={() => onWatch(r.id)} className="inline-flex h-5 shrink-0 items-center gap-1 rounded border border-line px-1.5 text-[11px] text-dim hover:bg-raise hover:text-ink focus-visible:outline-2 focus-visible:outline-st-working">
                      <Eye aria-hidden className="size-3" />
                      {r.endedAt ? 'Replay' : 'Watch'}
                    </button>
                  )}
                  <span className={`mono w-16 shrink-0 text-right text-xs leading-5 ${!r.endedAt ? 'text-st-working' : ''}`}>{ms === null ? 'stopped' : stepDuration(ms)}</span>
                  <span className="mono w-11 shrink-0 text-right text-xs leading-5 text-dim">{cost === undefined ? '' : cost === 0 ? 'free' : usd(cost)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
