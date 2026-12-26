'use client';

// The pill in the header: how much Masna is doing right now. Hover for what each worker is on and
// how much room there is; click for the Queue in this computer's settings.

import { Skeleton } from './Skeleton';
import Link from 'next/link';
import type { ProjectSummary, QueueView } from '@api/types.ts';
import { elapsed } from '../lib/format';
import { engineStatus, type EngineStatus, type QueueNow } from '../lib/nav';
import { factoryLive } from '../lib/projects';
import { COMPUTER_SETTINGS, QUEUE_SECTION } from '../lib/route';
import { KIND_LABEL } from './pages/Queue';
import { useEffect } from 'react';
import { useApi } from './useApi';
import { useNow } from './useNow';
import { HoverCard, HoverCardContent, HoverCardTrigger } from './ui/hover-card';


function Bars() {
  return (
    <span aria-hidden className="flex h-3 items-end gap-0.5">
      {[5, 11, 8].map((h, i) => (
        <span key={i} className="w-[3px] rounded-[1px] bg-masna motion-safe:animate-pulse" style={{ height: `${h}px`, animationDelay: `${i * 180}ms` }} />
      ))}
    </span>
  );
}

const ROLE: Record<string, string> = { plan: 'Plan', build: 'Build', review: 'Review', challenge: 'Challenge', fix: 'Fix' };

/** The card's body: each lane with what it is on, what waits, and the last day. Fetched only while open. */
function QueueSummary() {
  const { data } = useApi<QueueView>('/api/queue', { jobs: true });
  const now = useNow(1_000);
  if (!data)
    return (
      <div className="w-80 px-4 py-4">
        <Skeleton layout="lines" rows={4} label="Loading the queue" />
      </div>
    );
  const jobs = data.slots.filter((s) => s.lane === 'jobs');
  const busyJobs = jobs.filter((s) => s.job);
  const agentSlots = data.slots.filter((s) => s.lane === 'agents').length || data.settings.agents;
  const running = busyJobs.length + data.agents.length;
  const free = jobs.length - busyJobs.length + Math.max(0, agentSlots - data.agents.length);
  const done24 = data.last24h.reduce((n, r) => n + r.done, 0);
  const failed24 = data.last24h.reduce((n, r) => n + r.failed, 0);
  const gaveUp = data.failed.reduce((n, g) => n + g.jobs.length, 0);
  const Lane = ({ title, what, busy, of, children }: { title: string; what: string; busy: number; of: number; children: React.ReactNode }) => (
    <div className="border-t border-line px-4 py-2.5">
      <div className="mb-1 flex justify-between gap-3 text-xs text-dim">
        <span>
          {title} <span className="text-dim/70">· {what}</span>
        </span>
        <span className="font-medium text-ink">
          {busy} of {of} busy
        </span>
      </div>
      {busy ? children : <p className="text-xs text-dim">Free</p>}
    </div>
  );
  const Row = ({ tag, text, time, href }: { tag: string; text: string; time: string; href?: string }) => (
    <div className="flex items-center gap-2 py-1 text-sm">
      <span className="shrink-0 rounded bg-masna-bg px-1.5 py-px text-[0.7rem] font-medium text-masna">{tag}</span>
      {href ? (
        <Link href={href} className="min-w-0 flex-1 truncate hover:underline">
          {text}
        </Link>
      ) : (
        <span className="min-w-0 flex-1 truncate">{text}</span>
      )}
      <span className="mono shrink-0 text-xs text-dim">{time}</span>
    </div>
  );
  return (
    <div className="w-[22rem]">
      <div className="flex items-center gap-2 px-4 pb-2.5 pt-3 text-sm font-semibold">
        {running ? <Bars /> : <span aria-hidden className="size-1.5 rounded-full bg-faint" />}
        {running ? `${running} running` : 'Nothing running'}
        <span className="ml-auto text-xs font-normal text-dim">{free === jobs.length + agentSlots ? `all ${free} slots free` : `${free} slot${free === 1 ? '' : 's'} free`}</span>
      </div>
      <Lane title="Agents" what="build and review tasks" busy={data.agents.length} of={agentSlots}>
        {data.agents.map((a) => (
          <Row key={a.runId} tag={ROLE[a.role] ?? a.role} text={`#${a.taskId} ${a.title}`} time={elapsed(a.startedAt, now)} href={`/p/${encodeURIComponent(a.project)}/tasks/${a.taskId}`} />
        ))}
      </Lane>
      <Lane title="Jobs" what="judge, merge, sync" busy={busyJobs.length} of={jobs.length}>
        {busyJobs.map(({ job: j }) => (
          <Row
            key={j!.id}
            tag={KIND_LABEL[j!.kind] ?? j!.kind}
            text={j!.kind === 'linear' || j!.kind === 'board' ? j!.project : `${j!.project} ${j!.kind === 'task' ? `task #${j!.ref}` : `#${j!.ref}`}`}
            time={elapsed(j!.startedAt, now)}
            href={j!.kind === 'linear' || j!.kind === 'board' ? undefined : `/p/${encodeURIComponent(j!.project)}/${j!.kind === 'task' ? 'tasks' : 'prs'}/${j!.ref}`}
          />
        ))}
      </Lane>
      <div className="flex justify-between border-t border-line px-4 py-2.5 text-xs text-dim">
        <span>Waiting to start</span>
        <span className="font-medium text-ink">{data.waiting.length}</span>
      </div>
      {gaveUp > 0 && (
        <div className="flex justify-between border-t border-line px-4 py-2.5 text-xs text-bad">
          <span>Gave up, needs a look</span>
          <span className="font-medium">{gaveUp}</span>
        </div>
      )}
      <div className="flex items-center justify-between gap-3 border-t border-line bg-sunk px-4 py-2.5 text-xs text-dim">
        <span>
          Last 24h: {done24} job{done24 === 1 ? '' : 's'} done, {failed24} failed
        </span>
        <Link href={`${COMPUTER_SETTINGS}#${QUEUE_SECTION}`} className="font-medium text-ink hover:underline">
          Open Queue ›
        </Link>
      </div>
    </div>
  );
}

const DOT: Record<EngineStatus['tone'], string> = {
  agent: 'bg-agent shadow-[0_0_0_3px_var(--agent-bg)]',
  masna: 'bg-masna shadow-[0_0_0_3px_var(--masna-bg)]',
  you: 'bg-you',
  bad: 'bg-bad',
  idle: 'bg-faint',
};

/**
 * "Idle" or "1 agent working", with a dot in the colour of who is at work. A failed check of GitHub,
 * a job that gave up or an engine that does not answer shows here in red, since nothing else on the
 * page would say so. On a phone only the dot is left.
 */
export function QueueIndicator({ projects }: { projects: ProjectSummary[] | null }) {
  const { data, error, reload } = useApi<QueueNow>('/api/queue/counts', { jobs: true, runs: true });
  const now = useNow(15_000);
  // Live events stop when the engine does, so nothing would ask again: ask on the clock as well.
  useEffect(() => {
    void reload();
  }, [now, reload]);
  if (!data && !error) return null;
  const live = projects ? factoryLive(projects, now) : null;
  const st = engineStatus(error ? null : data, live?.tone === 'stuck' ? live.label : '');
  return (
    <HoverCard>
      <HoverCardTrigger asChild>
        <Link
          href={`${COMPUTER_SETTINGS}#${QUEUE_SECTION}`}
          aria-label={`${st.label}${st.sub ? `. ${st.sub}` : ''}. Open the Queue`}
          className={`flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-[10px] bg-panel px-3.5 text-[13px] leading-[1.45] tracking-normal shadow-card hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-masna sm:px-3 md:h-[33px] ${
            st.tone === 'bad' ? 'text-bad' : st.tone === 'idle' ? 'text-dim' : 'text-ink'
          }`}
        >
          <span aria-hidden className={`size-2 shrink-0 rounded-full ${DOT[st.tone]}`} />
          <span className="hidden sm:inline">{st.label}</span>
        </Link>
      </HoverCardTrigger>
      {!error && (
        <HoverCardContent side="bottom" align="end">
          <QueueSummary />
        </HoverCardContent>
      )}
    </HoverCard>
  );
}
