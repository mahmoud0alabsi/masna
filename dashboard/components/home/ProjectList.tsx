import Link from 'next/link';
import type { ProjectSummary } from '@api/types.ts';
import { usd } from '../../lib/format';
import { liveText, nowText, runsText } from '../../lib/projects';
import { StatusLight } from '../StatusLight';
import { pHref } from './shared';
import { RULE, statusOf } from './shared';

const COLS = 'grid grid-cols-1 gap-x-6 gap-y-1 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1.4fr)_minmax(0,1.2fr)_9.5rem]';

export function SevenDays({ p }: { p: ProjectSummary }) {
  const w = p.week;
  return (
    <div className="mono flex flex-col text-xs">
      <span className="text-ink">{w.merged} merged</span>
      <span className="text-dim">{w.mergedByFactory} by factory</span>
      <span className="text-dim" title={w.spendUsd === null ? 'No price is known for this week’s calls' : undefined}>
        {usd(w.spendUsd)} spent
      </span>
    </div>
  );
}

/** Every project as one row: who it is, how it is, what it is doing, what it did this week. */
export function ProjectList({ projects, nowMs }: { projects: ProjectSummary[]; nowMs: number }) {
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-panel">
      <div aria-hidden className={`${COLS} mono hidden border-b border-line px-4 py-2 text-[11px] uppercase tracking-wide text-dim md:grid`}>
        <span>Project</span>
        <span>Status</span>
        <span>Now</span>
        <span>7 days</span>
      </div>
      <ul aria-label="Projects">
      {projects.map((p) => {
        const st = statusOf(p);
        return (
          <li key={p.id} className="border-b border-line last:border-b-0">
          <Link
            href={pHref(p.id)}
            className={`${COLS} relative px-4 py-3 hover:bg-raise before:absolute before:inset-y-0 before:left-0 before:w-[3px] ${st.rank === 0 ? RULE[st.tone] : ''}`}
          >
            <div className="flex min-w-0 flex-col">
              <span className="mono truncate text-sm font-semibold">{p.id}</span>
              <span className="truncate text-xs text-dim" title={`${p.repo}${p.linearTeam ? ` · Linear ${p.linearTeam}` : ''}`}>
                {p.repo}
                {p.linearTeam ? ` · Linear ${p.linearTeam}` : ''}
              </span>
              <span className={`mono text-[11px] ${p.lastPollOk === false ? 'text-st-stuck' : 'text-dim'}`}>{liveText(p.lastPollAt, nowMs, p.lastPollOk !== false)}</span>
            </div>
            <div className="flex min-w-0 flex-col gap-0.5">
              <StatusLight tone={st.tone} label={st.label} pulse={st.tone === 'working'} className="text-sm" />
              <span className="pl-4 text-xs text-dim">{runsText(p)}</span>
            </div>
            <div className="min-w-0 self-center text-sm text-dim">
              {nowText(p, nowMs)}
            </div>
            <div className="self-center">
              <SevenDays p={p} />
            </div>
          </Link>
          </li>
        );
      })}
      </ul>
    </div>
  );
}
