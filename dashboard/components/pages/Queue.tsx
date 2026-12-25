'use client';

// The Queue page: what each worker runs now, the agents building tasks, what waits, what gave up.

import Link from 'next/link';
import { useState } from 'react';
import type { QueueJobView, QueueView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { ago, elapsed } from '../../lib/format';
import { useSession } from '../LiveProvider';
import { State } from '../State';
import { useApi } from '../useApi';
import { useNow } from '../useNow';

const PANEL = 'overflow-hidden rounded-xl border border-line bg-panel';
const HEAD = 'flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3';
const STAT = 'flex flex-col gap-1 rounded-xl border border-line bg-panel px-5 py-4';
const BTN = 'rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise disabled:opacity-50';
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

export function Queue() {
  const { session } = useSession();
  const { data, error } = useApi<QueueView>('/api/queue', { jobs: true, runs: true });
  const now = useNow(1000);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Loading the queue…" layout="cards" />;

  const retry = async (project?: string) => {
    if (!session) return;
    setBusy(true);
    const r = await postAction('/api/jobs/retry', project ? { project } : {}, session.csrf);
    setBusy(false);
    setNote({ ok: r.ok, text: r.ok ? (r.note ?? 'Retrying.') : (r.error ?? 'The factory refused.') });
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
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Queue</h1>
          <p className="mt-1 text-dim">Work the factory runs for every project on this machine.</p>
        </div>
        <Link href="/settings#workers" className="rounded-md border border-line bg-panel px-3 py-1.5 text-sm font-medium hover:bg-raise">
          Change limits
        </Link>
      </div>
      {note && (
        <p role="status" className={`text-sm ${note.ok ? 'text-st-done' : 'text-st-stuck'}`}>
          {note.text}
        </p>
      )}
      {data.warnings.length > 0 && (
        <ul role="alert" className="rounded-xl border border-st-stuck/40 bg-st-stuck/10 px-4 py-3 text-sm">
          {data.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Meter label="Job slots busy" used={busyJobs.length} of={s.jobs} sub="Judging, merging, checks and Linear sync: seconds each" />
        <Meter label="Agents busy" used={Math.max(busyAgents.length, data.agents.length)} of={s.agents} sub="Building and reviewing tasks: minutes each" />
        <div className={STAT}>
          <span className="text-sm text-dim">Waiting or gave up</span>
          <span className={`text-3xl font-semibold tracking-tight ${data.counts.failed ? 'text-st-stuck' : stuck ? '' : 'text-st-done'}`}>{stuck}</span>
          <span className="text-sm text-dim">
            {data.counts.failed ? `${plural(data.counts.failed, 'job')} gave up after 5 tries` : data.waiting.length ? `${data.waiting.length} waiting to run` : 'A job gives up after 5 tries'}
          </span>
        </div>
      </div>

      <section aria-labelledby="run-h" className={PANEL}>
        <div className={HEAD}>
          <h2 id="run-h" className="font-semibold">
            Running now
          </h2>
          <span className="text-sm text-dim">
            {s.jobs} job slots, {plural(s.agents, 'agent')}, {s.containerCpus} CPUs and {s.containerMemoryGb} GB per agent
          </span>
        </div>
        {busyJobs.length === 0 && data.agents.length === 0 ? (
          <p className="px-5 py-5 text-dim">Nothing is running. Agents start when you approve a plan, or a PR needs a review.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.agents.map((a) => (
              <li key={`a-${a.runId}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-5 py-3 text-sm">
                <span className="size-2 rounded-full bg-st-working motion-safe:animate-pulse" aria-hidden />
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
              <li key={`j-${slot.job!.id}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-5 py-3 text-sm">
                <span className="size-2 rounded-full bg-st-working" aria-hidden />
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
            <h2 id="wait-h" className="font-semibold">
              Waiting
            </h2>
            <span className="text-sm text-dim">{plural(data.waiting.length, 'job')}</span>
          </div>
          <ul className="divide-y divide-line">
            {data.waiting.slice(0, 100).map((j) => (
              <li key={j.id} className="grid gap-x-4 gap-y-1 px-5 py-3 text-sm md:grid-cols-[11rem_minmax(0,1fr)_8rem]">
                <span className="flex flex-col">
                  <span className="font-medium">{KIND_LABEL[j.kind] ?? j.kind}</span>
                  <Target j={j} />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="text-dim">{j.reason}</span>
                  {j.lastError && <span className="truncate text-xs text-st-stuck">{j.lastError}</span>}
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
        <section aria-labelledby="failed-h" className={`${PANEL} border-st-stuck/40`}>
          <div className={HEAD}>
            <h2 id="failed-h" className="font-semibold text-st-stuck">
              Gave up
            </h2>
            {session?.can.retryJobs && (
              <button type="button" className={BTN} disabled={busy} onClick={() => retry()}>
                Retry all {data.counts.failed}
              </button>
            )}
          </div>
          <ul className="divide-y divide-line">
            {data.failed.map((g) => {
              const projects = [...new Set(g.jobs.map((j) => j.project))];
              return (
                <li key={g.cause} className="flex flex-col gap-1 px-5 py-3 text-sm">
                  <span className="text-st-stuck">{g.cause}</span>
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

      <section aria-labelledby="day-h" className={PANEL}>
        <div className={HEAD}>
          <h2 id="day-h" className="font-semibold">
            Last 24 hours
          </h2>
          <span className="text-sm text-dim">
            {plural(dayDone, 'job')} done · {dayFailed} gave up
          </span>
        </div>
        {data.last24h.length === 0 ? (
          <p className="px-5 py-5 text-dim">No job finished in the last 24 hours.</p>
        ) : (
          <ul className="divide-y divide-line">
            {[...data.last24h]
              .sort((a, b) => b.done + b.failed - (a.done + a.failed))
              .map((r) => (
                <li key={r.kind} className="grid grid-cols-[10rem_minmax(0,1fr)_5rem] items-center gap-4 px-5 py-3 text-sm max-sm:grid-cols-[minmax(0,1fr)_5rem]">
                  <span>{KIND_PLURAL[r.kind] ?? KIND_LABEL[r.kind] ?? r.kind}</span>
                  <span className="h-2 overflow-hidden rounded-full bg-raise max-sm:hidden" aria-hidden>
                    <span className="block h-full rounded-full bg-st-working" style={{ width: `${dayMax ? Math.max(2, ((r.done + r.failed) / dayMax) * 100) : 0}%` }} />
                  </span>
                  <span className="text-right mono text-sm">
                    {r.done}
                    {r.failed > 0 && <span className="text-st-stuck"> +{r.failed} gave up</span>}
                  </span>
                </li>
              ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Meter({ label, used, of, sub }: { label: string; used: number; of: number; sub: string }) {
  return (
    <div className={STAT}>
      <span className="text-sm text-dim">{label}</span>
      <span className="text-3xl font-semibold tracking-tight">
        {used} <span className="text-lg font-medium text-dim">of {of}</span>
      </span>
      <span className="my-1 h-1.5 overflow-hidden rounded-full bg-raise" aria-hidden>
        <span className="block h-full rounded-full bg-st-working" style={{ width: `${of ? (used / of) * 100 : 0}%` }} />
      </span>
      <span className="text-sm text-dim">{sub}</span>
    </div>
  );
}
