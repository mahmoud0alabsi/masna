import Link from 'next/link';
import type { ProjectSummary } from '@api/types.ts';
import { liveText, nowText, runsText } from '../../lib/projects';
import { StatusLight } from '../StatusLight';
import { inboxHref } from '../../lib/route';
import { ActivityStrip } from './ActivityStrip';
import { SevenDays } from './ProjectList';
import { RULE, statusOf } from './shared';

/** The same projects as cards, each with its last 14 days of merges. */
export function ProjectCards({ projects, nowMs }: { projects: ProjectSummary[]; nowMs: number }) {
  return (
    <ul aria-label="Projects" className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr))]">
      {projects.map((p) => {
        const st = statusOf(p);
        return (
          <li key={p.id}>
            <Link
              href={inboxHref(p.id)}
              className={`relative flex h-full flex-col gap-3 overflow-hidden rounded-lg border border-line bg-panel p-4 hover:bg-sunk before:absolute before:inset-y-0 before:left-0 before:w-[3px] ${st.rank === 0 ? RULE[st.tone] : ''}`}
            >
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-base font-semibold">{p.id}</span>
                <span className="truncate text-xs text-dim">{p.repo}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <StatusLight tone={st.tone} label={st.label} pulse={st.tone === 'working'} className="text-sm" />
                <span className="pl-4 text-xs text-dim">{runsText(p)}</span>
              </div>
              <p className="text-sm text-dim">{nowText(p, nowMs)}</p>
              <div className="mt-auto flex items-end justify-between gap-4 border-t border-line pt-3">
                <SevenDays p={p} />
                <div className="w-32">
                  <ActivityStrip daily={p.daily} nowMs={nowMs} />
                </div>
              </div>
              <span className={`text-xs ${p.lastPollOk === false ? 'text-bad' : 'text-dim'}`}>
                {liveText(p.lastPollAt, nowMs, p.lastPollOk !== false)}
                {p.linearTeam ? ` · Linear ${p.linearTeam}` : p.board ? ' · GitHub board' : ''}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
