'use client';

// The Queue and limits section of the settings for every project (once the Queue page and the
// Workers settings): how busy the agents and job slots are, what runs now, what waits, what gave
// up, and under those the limits themselves.

import Link from 'next/link';
import { useState } from 'react';
import type { QueueJobView, QueueView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { ago, elapsed } from '../../lib/format';
import { answerOf, type Answer } from '../../lib/settings';
import { useSession } from '../LiveProvider';
import { useNow } from '../useNow';
import { Feedback, Group, More, Section } from '../settings/parts';
import { SkeletonRows } from '../Skeleton';
import { AgentUpdates } from '../AgentUpdates';
import { Button } from '../ui/button';
import { WorkersSettings } from '../WorkersSettings';
import { BusyButton } from '../Saving';

const LINK = 'underline decoration-line-2 underline-offset-2 hover:decoration-ink';
const LIST = 'flex flex-col divide-y divide-line';
export const KIND_LABEL: Record<string, string> = {
  gate: 'Judge PR',
  enforce: 'Merge PR',
  outcome: 'Check merged PR',
  revert: 'Watch main after merge',
  learn: 'Write down lessons',
  task: 'Move task on',
  linear: 'Sync Linear',
  board: 'Sync GitHub board',
};

const KIND_PLURAL: Record<string, string> = {
  gate: 'Judge PRs',
  enforce: 'Merge PRs',
  outcome: 'Check merged PRs',
  revert: 'Watch main after merges',
  learn: 'Write down lessons',
  task: 'Move tasks on',
  linear: 'Sync Linear',
  board: 'Sync GitHub board',
};

function Target({ j }: { j: QueueJobView }) {
  const base = `/p/${encodeURIComponent(j.project)}`;
  if (j.kind === 'linear' || j.kind === 'board') return <span className="mono text-xs text-dim">{j.project}</span>;
  const href = j.kind === 'task' || j.kind === 'learn' ? `${base}/tasks/${j.ref}` : `${base}/prs/${j.ref}`;
  return (
    <Link href={href} className={`mono text-xs ${LINK}`}>
      {j.project} {j.kind === 'task' || j.kind === 'learn' ? `task #${j.ref}` : `#${j.ref}`}
    </Link>
  );
}

function inText(iso: string, now: number): string {
  const s = Math.round((Date.parse(iso) - now) / 1000);
  if (s <= 0) return 'now';
  if (s < 60) return `in ${s}s`;
  if (s < 3600) return `in ${Math.round(s / 60)}m`;
  return `in ${Math.round(s / 3600)}h`;
}

const ABOUT = 'The work Masna runs for every project on this computer, and how much of it may run at once.';

export function QueueSection({ data, error, reload, editable }: { data: QueueView | null; error: string | null; reload: () => Promise<void>; editable: boolean }) {
  const { session } = useSession();
  const now = useNow(1000);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Answer | null>(null);
  if (!data)
    return (
      <Section id="queue" title="Queue and limits" about={ABOUT}>
        <div className="py-3">
          {error ? (
            <p role="alert" className="text-bad">
              {error}
            </p>
          ) : (
            <div role="status">
              <span className="sr-only">Loading the queue</span>
              <SkeletonRows rows={3} bare />
            </div>
          )}
        </div>
      </Section>
    );

  const retry = async (project?: string) => {
    if (!session) return;
    setBusy(true);
    const r = await postAction('/api/jobs/retry', project ? { project } : {}, session.csrf);
    setBusy(false);
    setNote(answerOf(r, 'Retrying.'));
  };
  const jobSlots = data.slots.filter((s) => s.lane === 'jobs');
  const agentSlots = data.slots.filter((s) => s.lane === 'agents');
  const s = data.settings;

  const busyJobs = jobSlots.filter((x) => x.job);
  const busyAgents = agentSlots.filter((x) => x.job);
  const dayMax = Math.max(0, ...data.last24h.map((r) => r.done + r.failed));
  const dayDone = data.last24h.reduce((n, r) => n + r.done, 0);
  const dayFailed = data.last24h.reduce((n, r) => n + r.failed, 0);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

  return (
    <Section id="queue" title="Queue and limits" about={ABOUT}>
      <div className="grid gap-x-8 gap-y-4 py-3 sm:grid-cols-3">
        <Meter label="Agents" used={Math.max(busyAgents.length, data.agents.length)} of={s.agents} />
        <Meter label="Job slots" used={busyJobs.length} of={s.jobs} />
        <div className="flex min-w-0 flex-col">
          <span className="text-dim">Gave up in 24 hours</span>
          <b className="text-[15px] font-medium tabular-nums">{dayFailed}</b>
          <span className="text-xs text-dim">
            {plural(dayDone, 'job')} done{data.waiting.length ? `, ${data.waiting.length} waiting` : ''}
            {data.counts.failed > dayFailed ? `, ${data.counts.failed} gave up in all` : ''}
          </span>
        </div>
      </div>

      <section aria-labelledby="run-h" className={LIST}>
        <h3 id="run-h" className="sr-only">
          Running now
        </h3>
        {busyJobs.length === 0 && data.agents.length === 0 ? (
          <p className="py-3 text-dim">Nothing is running. Agents start when you approve a plan, or a pull request needs a review.</p>
        ) : (
          <ul className={LIST}>
            {data.agents.map((a) => (
              <li key={`a-${a.runId}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-2.5">
                <span className="size-[7px] rounded-full bg-masna motion-safe:animate-pulse" aria-hidden />
                <span className="flex min-w-0 flex-col">
                  <Link href={`/p/${encodeURIComponent(a.project)}/tasks/${a.num}`} className={`truncate font-medium ${LINK}`}>
                    {a.title}
                  </Link>
                  <span className="text-xs text-dim">
                    {a.project} · {a.role} agent · {a.runner === 'codex' ? 'Codex' : a.runner === 'opencode' ? 'OpenCode' : 'Claude Code'}
                  </span>
                </span>
                <span className="mono text-xs text-dim">{elapsed(a.startedAt, now)}</span>
              </li>
            ))}
            {busyJobs.map((slot) => (
              <li key={`j-${slot.job!.id}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-2.5">
                <span className="size-[7px] rounded-full bg-masna" aria-hidden />
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium">{KIND_LABEL[slot.job!.kind] ?? slot.job!.kind}</span>
                  <span className="flex gap-2">
                    <Target j={slot.job!} />
                    {slot.job!.attempts > 1 && <span className="text-xs text-dim">try {slot.job!.attempts} of 5</span>}
                  </span>
                </span>
                <span className="mono text-xs text-dim">{elapsed(slot.job!.startedAt, now)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {data.waiting.length > 0 && (
        <section aria-labelledby="wait-h" className={LIST}>
          <Group label="Waiting" aside={plural(data.waiting.length, 'job')} />
          <h3 id="wait-h" className="sr-only">
            Waiting
          </h3>
          <ul className={LIST}>
            {data.waiting.slice(0, 100).map((j) => (
              <li key={j.id} className="grid gap-x-4 gap-y-1 py-2.5 md:grid-cols-[11rem_minmax(0,1fr)_8rem]">
                <span className="flex flex-col">
                  <span className="font-medium">{KIND_LABEL[j.kind] ?? j.kind}</span>
                  <Target j={j} />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="text-dim">{j.reason}</span>
                  {j.lastError && <span className="truncate text-xs text-bad">{j.lastError}</span>}
                </span>
                <span className="text-xs text-dim md:text-right">
                  {inText(j.runAfter, now)}
                  {j.attempts > 0 ? ` · try ${j.attempts + 1} of 5` : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.failed.length > 0 && (
        <section aria-labelledby="failed-h" className={LIST}>
          <Group label="Gave up" aside="Fix the cause first (a missing key, a removed repository), then retry: each job gets 5 fresh tries." />
          <h3 id="failed-h" className="sr-only">
            Gave up
          </h3>
          <ul className={LIST}>
            {data.failed.map((g) => {
              const projects = [...new Set(g.jobs.map((j) => j.project))];
              return (
                <li key={g.cause} className="flex flex-col gap-1 py-2.5">
                  <span className="text-bad">{g.cause}</span>
                  <span className="text-xs text-dim">
                    {plural(g.jobs.length, 'job')}: {[...new Set(g.jobs.map((j) => KIND_LABEL[j.kind] ?? j.kind))].join(', ')} · {projects.join(', ')} · last {ago(g.jobs[0].updatedAt, now)}
                  </span>
                  <span className="flex flex-wrap gap-2">
                    {g.jobs.slice(0, 12).map((j) => (
                      <Target key={j.id} j={j} />
                    ))}
                    {g.jobs.length > 12 && <span className="text-xs text-dim">and {g.jobs.length - 12} more</span>}
                  </span>
                </li>
              );
            })}
          </ul>
          {(session?.can.retryJobs || note) && (
            <div className="flex flex-wrap items-center gap-3 py-3">
              {session?.can.retryJobs && (
                <BusyButton variant="outline" disabled={busy} onClick={() => retry()}>
                  Retry all {data.counts.failed}
                </BusyButton>
              )}
              <Feedback note={note} />
            </div>
          )}
        </section>
      )}

      {data.last24h.length > 0 && (
        <div className="py-3">
          <More
            label={
              <>
                Last 24 hours: {plural(dayDone, 'job')} done, {dayFailed} gave up
              </>
            }
          >
            <ul className="flex flex-col">
              {[...data.last24h]
                .sort((a, b) => b.done + b.failed - (a.done + a.failed))
                .map((r) => (
                  <li key={r.kind} className="grid grid-cols-[11rem_minmax(0,1fr)_auto] items-center gap-4 py-1 max-sm:grid-cols-[minmax(0,1fr)_auto]">
                    <span>{KIND_PLURAL[r.kind] ?? KIND_LABEL[r.kind] ?? r.kind}</span>
                    <span className="h-1 overflow-hidden rounded-full bg-line max-sm:hidden" aria-hidden>
                      <span className="block h-full rounded-full bg-masna" style={{ width: `${dayMax ? Math.max(2, ((r.done + r.failed) / dayMax) * 100) : 0}%` }} />
                    </span>
                    <span className="mono min-w-10 text-right">
                      {r.done}
                      {r.failed > 0 && <span className="text-bad"> +{r.failed} gave up</span>}
                    </span>
                  </li>
                ))}
            </ul>
          </More>
        </div>
      )}
      <WorkersSettings data={data} reload={reload} editable={editable} />
      <AgentUpdates data={data} reload={reload} editable={editable} />
    </Section>
  );
}

function Meter({ label, used, of }: { label: string; used: number; of: number }) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className="text-dim">{label}</span>
      <b className="text-[15px] font-medium tabular-nums">
        {used} of {of} busy
      </b>
      <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-line" aria-hidden>
        <span className="block h-full rounded-full bg-masna" style={{ width: `${of ? Math.min(100, (used / of) * 100) : 0}%` }} />
      </span>
    </div>
  );
}
