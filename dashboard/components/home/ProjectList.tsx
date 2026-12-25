import Link from 'next/link';
import type { ProjectSummary } from '@api/types.ts';
import { usd } from '../../lib/format';
import { liveText, nowText, runsText } from '../../lib/projects';
import { Initial } from '../ProjectSwitcher';
import { StatusLight } from '../StatusLight';
import { inboxHref } from '../../lib/route';
import { RULE, statusOf } from './shared';

const COLS = 'grid grid-cols-1 gap-x-6 gap-y-1 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1.4fr)_minmax(0,1.2fr)_9.5rem]';

export function SevenDays({ p }: { p: ProjectSummary }) {
  const w = p.week;
  return (
    <div className="mono flex flex-col text-sm">
      <span className="text-ink">{w.merged} merged</span>
      <span className="text-dim">{w.mergedByFactory} by your rules</span>
      <span className="text-dim" title={w.spendUsd === null ? 'No price is known for this week’s calls' : undefined}>
        {usd(w.spendUsd)} spent
      </span>
    </div>
  );
}

/** Every project as one row: who it is, how it is, what it is doing, what it did this week. */
export function ProjectList({ projects, nowMs }: { projects: ProjectSummary[]; nowMs: number }) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel">
      <div aria-hidden className={`${COLS} hidden border-b border-line px-5 py-2.5 text-sm text-dim md:grid`}>
        <span>Project</span>
        <span>Status</span>
        <span>Now</span>
        <span>Last 7 days</span>
      </div>
      <ul aria-label="Projects">
      {projects.map((p) => {
        const st = statusOf(p);
        return (
          <li key={p.id} className="border-b border-line last:border-b-0">
          <Link
            href={inboxHref(p.id)}
            className={`${COLS} relative items-center px-5 py-4 hover:bg-sunk before:absolute before:inset-y-0 before:left-0 before:w-[3px] ${st.rank === 0 ? RULE[st.tone] : ''}`}
          >
            <div className="flex min-w-0 items-center gap-3">
              <Initial id={p.id} />
              <div className="flex min-w-0 flex-col">
                <span className="truncate font-semibold">{p.id}</span>
                <span className="code truncate text-xs text-dim" title={p.repo}>
                  {p.repo}
                </span>
                <span className={`text-xs ${p.lastPollOk === false ? 'text-bad' : 'text-dim'}`}>
                  {p.linearTeam ? `Linear ${p.linearTeam} · ` : p.board ? 'GitHub board · ' : ''}
                  {liveText(p.lastPollAt, nowMs, p.lastPollOk !== false)}
                </span>
              </div>
            </div>
            <div className="flex min-w-0 flex-col gap-0.5">
              <StatusLight tone={st.tone} label={st.label} pulse={st.tone === 'working'} className="text-sm" />
              <span className="pl-4 text-xs text-dim">{runsText(p)}</span>
            </div>
            <div className="min-w-0 text-sm text-dim">
              {nowText(p, nowMs)}
            </div>
            <div>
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
