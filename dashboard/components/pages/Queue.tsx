'use client';

// The Queue section of this computer's settings (once its own page): what each worker runs now,
// the agents building tasks, what waits, what gave up.

import Link from 'next/link';
import { useState } from 'react';
import type { QueueJobView, QueueView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { ago, elapsed } from '../../lib/format';
import { useSession } from '../LiveProvider';
import { State } from '../State';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { SettingsSection } from '../ProjectConfig';
import { SkeletonRows } from '../Skeleton';

// Each part of the section: a heading row, then its list.
const PANEL = 'flex flex-col';
const HEAD = 'flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-5 pt-3.5 pb-2';
const H3 = 'text-[13px] font-semibold';
const STAT = 'flex min-w-0 flex-col gap-0.5';
const BTN = 'rounded-md border border-line-2 px-3 py-1.5 text-[13px] font-medium hover:bg-line disabled:opacity-50';
const LINK = 'underline decoration-line underline-offset-2 hover:decoration-ink';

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

export function QueueSection() {
  const { session } = useSession();
  const { data, error } = useApi<QueueView>('/api/queue', { jobs: true, runs: true });
  const now = useNow(1000);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  if (!data)
    return (
      <SettingsSection id="queue" title="Queue">
        <div className="px-5 py-4">
          {error ? (
            <p role="alert" className="text-[13px] text-bad">
              {error}
            </p>
          ) : (
            <div role="status">
              <span className="sr-only">Loading the queue</span>
              <SkeletonRows rows={3} bare />
            </div>
          )}
        </div>
      </SettingsSection>
    );

  const retry = async (project?: string) => {
    if (!session) return;
    setBusy(true);
    const r = await postAction('/api/jobs/retry', project ? { project } : {}, session.csrf);
    setBusy(false);
    setNote({ ok: r.ok, text: r.ok ? (r.note ?? 'Retrying.') : (r.error ?? 'Masna refused.') });
  };
  const jobSlots = data.slots.filter((s) => s.lane === 'jobs');
  const agentSlots = data.slots.filter((s) => s.lane === 'agents');
  const s = data.settings;

  const busyJobs = jobSlots.filter((x) => x.job);
  const busyAgents = agentSlots.filter((x) => x.job);
  const stuck = data.waiting.length + data.counts.failed;
  const dayMax = Math.max(0, ...data.last24h.map((r) => r.done + r.failed));
  const dayDone = data.last24h.reduce((n, r) => n + r.done, 0);
  const dayFailed = data.last24h.reduce((n, r) => n + r.failed, 0);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

  return (
    <SettingsSection
      id="queue"
      title="Queue"
      aside={
        <>
          Work Masna runs for every project on this computer ·{' '}
          <a href="#workers" className={LINK}>
            Change limits
          </a>
        </>
      }
    >
      {/* The limits' warnings (Docker not running, too many agents for this computer) show once, under Workers just above. */}
      {note && (
        <p role="status" className={`px-5 py-3 text-[13px] ${note.ok ? 'text-ok' : 'text-bad'}`}>
          {note.text}
        </p>
      )}

      <div className="grid gap-x-6 gap-y-4 px-5 py-4 sm:grid-cols-3">
        <Meter label="Agents" used={Math.max(busyAgents.length, data.agents.length)} of={s.agents} sub="Building and reviewing tasks: minutes each" />
        <Meter label="Job slots" used={busyJobs.length} of={s.jobs} sub="Judging, merging, checks and Linear sync: seconds each" />
        <div className={STAT}>
          <span className="text-[12.5px] text-dim">Waiting or gave up</span>
          <span className={`font-display text-xl font-medium tracking-[-0.03em] tabular-nums ${data.counts.failed ? 'text-bad' : ''}`}>{stuck}</span>
          <span className="text-xs text-dim">
            {data.counts.failed ? `${plural(data.counts.failed, 'job')} gave up after 5 tries` : data.waiting.length ? `${data.waiting.length} waiting to run` : 'A job gives up after 5 tries'}
          </span>
        </div>
      </div>

      <section aria-labelledby="run-h" className={PANEL}>
        <div className={HEAD}>
          <h3 id="run-h" className={H3}>
            Running now
          </h3>
          <span className="text-xs text-dim">
            {s.jobs} job slots, {plural(s.agents, 'agent')}, {s.containerCpus} CPUs and {s.containerMemoryGb} GB per agent
          </span>
        </div>
        {busyJobs.length === 0 && data.agents.length === 0 ? (
          <p className="px-5 pb-4 text-[13px] text-dim">Nothing is running. Agents start when you approve a plan, or a PR needs a review.</p>
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {data.agents.map((a) => (
              <li key={`a-${a.runId}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-5 py-2.5 text-[13px]">
                <span className="size-2 rounded-full bg-masna motion-safe:animate-pulse" aria-hidden />
                <span className="flex min-w-0 flex-col">
                  <Link href={`/p/${encodeURIComponent(a.project)}/tasks/${a.taskId}`} className={`truncate font-medium ${LINK}`}>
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
              <li key={`j-${slot.job!.id}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-5 py-2.5 text-[13px]">
                <span className="size-2 rounded-full bg-masna" aria-hidden />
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
        <section aria-labelledby="wait-h" className={PANEL}>
          <div className={HEAD}>
            <h3 id="wait-h" className={H3}>
              Waiting
            </h3>
            <span className="text-xs text-dim">{plural(data.waiting.length, 'job')}</span>
          </div>
          <ul className="divide-y divide-line border-t border-line">
            {data.waiting.slice(0, 100).map((j) => (
              <li key={j.id} className="grid gap-x-4 gap-y-1 px-5 py-2.5 text-[13px] md:grid-cols-[11rem_minmax(0,1fr)_8rem]">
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
        <section aria-labelledby="failed-h" className={PANEL}>
          <div className={HEAD}>
            <h3 id="failed-h" className={`${H3} text-bad`}>
              Gave up
            </h3>
            {session?.can.retryJobs && (
              <button type="button" className={BTN} disabled={busy} onClick={() => retry()}>
                Retry all {data.counts.failed}
              </button>
            )}
          </div>
          <ul className="divide-y divide-line border-t border-line">
            {data.failed.map((g) => {
              const projects = [...new Set(g.jobs.map((j) => j.project))];
              return (
                <li key={g.cause} className="flex flex-col gap-1 px-5 py-2.5 text-[13px]">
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
          <p className="border-t border-line px-5 py-3 text-xs text-dim">Fix the cause first (a missing key, a removed repo), then retry: retried jobs start again with 5 fresh tries.</p>
        </section>
      )}

      <section aria-labelledby="q-day-h" className={PANEL}>
        <div className={HEAD}>
          <h3 id="q-day-h" className={H3}>
            Last 24 hours
          </h3>
          <span className="text-xs text-dim">
            {plural(dayDone, 'job')} done · {dayFailed} gave up
          </span>
        </div>
        {data.last24h.length === 0 ? (
          <p className="px-5 pb-4 text-[13px] text-dim">No job finished in the last 24 hours.</p>
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {[...data.last24h]
              .sort((a, b) => b.done + b.failed - (a.done + a.failed))
              .map((r) => (
                <li key={r.kind} className="grid grid-cols-[10rem_minmax(0,1fr)_5rem] items-center gap-4 px-5 py-2.5 text-[13px] max-sm:grid-cols-[minmax(0,1fr)_5rem]">
                  <span>{KIND_PLURAL[r.kind] ?? KIND_LABEL[r.kind] ?? r.kind}</span>
                  <span className="h-1.5 overflow-hidden rounded-full bg-line max-sm:hidden" aria-hidden>
                    <span className="block h-full rounded-full bg-masna" style={{ width: `${dayMax ? Math.max(2, ((r.done + r.failed) / dayMax) * 100) : 0}%` }} />
                  </span>
                  <span className="text-right mono text-[13px]">
                    {r.done}
                    {r.failed > 0 && <span className="text-bad"> +{r.failed} gave up</span>}
                  </span>
                </li>
              ))}
          </ul>
        )}
      </section>
    </SettingsSection>
  );
}

function Meter({ label, used, of, sub }: { label: string; used: number; of: number; sub: string }) {
  return (
    <div className={STAT}>
      <span className="text-[12.5px] text-dim">{label}</span>
      <span className="font-display text-xl font-medium tracking-[-0.03em] tabular-nums">
        {used} of {of} busy
      </span>
      <span className="my-1 h-[3px] max-w-40 overflow-hidden rounded-full bg-line" aria-hidden>
        <span className="block h-full rounded-full bg-masna" style={{ width: `${of ? Math.min(100, (used / of) * 100) : 0}%` }} />
      </span>
      <span className="text-xs text-dim">{sub}</span>
    </div>
  );
}
