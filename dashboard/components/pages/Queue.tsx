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

const CARD = 'flex flex-col gap-3 rounded-lg border border-line bg-panel p-4';
const H2 = 'text-sm font-semibold';
const BTN = 'rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise disabled:opacity-50';
const LINK = 'underline decoration-line underline-offset-2 hover:decoration-ink';

export const KIND_LABEL: Record<string, string> = {
  gate: 'Judge PR',
  enforce: 'Merge PR',
  outcome: 'Check merged PR',
  revert: 'Watch main after merge',
  task: 'Move task on',
  linear: 'Sync Linear',
};

function Target({ j }: { j: QueueJobView }) {
  const base = `/p/${encodeURIComponent(j.project)}`;
  if (j.kind === 'linear') return <span className="mono text-xs text-dim">{j.project}</span>;
  const href = j.kind === 'task' ? `${base}/tasks/${j.ref}` : `${base}/prs/${j.ref}`;
  return (
    <Link href={href} className={`mono text-xs ${LINK}`}>
      {j.project} {j.kind === 'task' ? `task #${j.ref}` : `#${j.ref}`}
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
  if (!data) return <State kind="loading" text="Loading the queue…" />;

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

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-semibold">Queue</h1>
        <p className="text-xs text-dim">
          {s.jobs} job{s.jobs === 1 ? '' : 's'} and {s.agents} agent{s.agents === 1 ? '' : 's'} at once ·{' '}
          <Link href="/settings#workers" className={LINK}>
            change
          </Link>
        </p>
      </div>
      {note && <p className={`text-sm ${note.ok ? 'text-st-done' : 'text-st-stuck'}`}>{note.text}</p>}
      {data.warnings.length > 0 && (
        <ul className="rounded-md border border-st-stuck/40 px-3 py-2 text-sm text-st-stuck">
          {data.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}

      <section aria-labelledby="slots-h" className={CARD}>
        <h2 id="slots-h" className={H2}>
          Workers now
        </h2>
        {[
          ['Jobs', 'Judging, merging, outcome checks and Linear sync: seconds each.', jobSlots] as const,
          ['Agents', 'Building and reviewing tasks in a container: minutes each.', agentSlots] as const,
        ].map(([label, hint, slots]) => (
          <div key={label} className="flex flex-col gap-1.5">
            <p className="text-xs text-dim">
              <span className="font-medium text-ink">{label}</span> · {hint}
            </p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {slots.map((slot, i) => (
                <li key={slot.job?.id ?? `idle-${label}-${i}`} className="flex items-center gap-3 rounded-md border border-line px-3 py-2 text-sm">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${slot.job ? 'bg-st-working' : 'bg-line'}`} aria-hidden />
                  {slot.job ? (
                    <>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span>{KIND_LABEL[slot.job.kind] ?? slot.job.kind}</span>
                        <span className="flex gap-2">
                          <Target j={slot.job} />
                          {slot.job.attempts > 1 && <span className="text-xs text-dim">try {slot.job.attempts} of 5</span>}
                        </span>
                      </span>
                      <span className="mono text-xs text-dim">{elapsed(slot.job.startedAt, now)}</span>
                    </>
                  ) : (
                    <span className="text-dim">Idle</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section aria-labelledby="agents-h" className={CARD}>
        <h2 id="agents-h" className={H2}>
          Agents now
        </h2>
        {data.agents.length === 0 ? (
          <p className="text-sm text-dim">No agent is running. Agents start when a task is approved to build, or its PR needs a review.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.agents.map((a) => (
              <li key={a.runId} className="flex flex-wrap items-center gap-3 rounded-md border border-line px-3 py-2 text-sm">
                <span className="h-2 w-2 rounded-full bg-st-working" aria-hidden />
                <Link href={`/p/${encodeURIComponent(a.project)}/tasks/${a.taskId}`} className={`min-w-0 flex-1 truncate ${LINK}`}>
                  {a.title}
                </Link>
                <span className="text-xs text-dim">
                  {a.role} · {a.runner === 'codex' ? 'Codex' : 'Claude Code'} · {s.containerCpus} CPUs, {s.containerMemoryGb} GB
                </span>
                <span className="mono text-xs text-dim">{elapsed(a.startedAt, now)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="wait-h" className={CARD}>
        <h2 id="wait-h" className={H2}>
          Waiting <span className="mono text-xs text-dim">{data.waiting.length}</span>
        </h2>
        {data.waiting.length === 0 ? (
          <p className="text-sm text-dim">Nothing is waiting.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs text-dim">
                <tr>
                  <th scope="col" className="py-1 font-medium">Job</th>
                  <th scope="col" className="py-1 font-medium">For</th>
                  <th scope="col" className="py-1 font-medium">Why</th>
                  <th scope="col" className="py-1 font-medium">Runs</th>
                  <th scope="col" className="py-1 font-medium">Last error</th>
                </tr>
              </thead>
              <tbody>
                {data.waiting.slice(0, 100).map((j) => (
                  <tr key={j.id} className="border-t border-line align-top">
                    <td className="py-1.5 pr-3 text-xs">{KIND_LABEL[j.kind] ?? j.kind}</td>
                    <td className="py-1.5 pr-3">
                      <Target j={j} />
                    </td>
                    <td className="py-1.5 pr-3 text-xs text-dim">{j.reason}</td>
                    <td className="py-1.5 pr-3 text-xs text-dim">
                      {inText(j.runAfter, now)}
                      {j.attempts > 0 ? ` · try ${j.attempts + 1} of 5` : ''}
                    </td>
                    <td className="py-1.5 text-xs text-st-stuck">{j.lastError ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="failed-h" className={CARD}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="failed-h" className={H2}>
            Gave up <span className="mono text-xs text-dim">{data.counts.failed}</span>
          </h2>
          {data.counts.failed > 0 && session?.can.retryJobs && (
            <button type="button" className={BTN} disabled={busy} onClick={() => retry()}>
              Retry all {data.counts.failed}
            </button>
          )}
        </div>
        {data.failed.length === 0 ? (
          <p className="text-sm text-dim">No job has given up. A job gives up after 5 tries, waiting longer between each.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.failed.map((g) => {
              const projects = [...new Set(g.jobs.map((j) => j.project))];
              return (
                <li key={g.cause} className="flex flex-col gap-1 rounded-md border border-line px-3 py-2 text-sm">
                  <span className="text-st-stuck">{g.cause}</span>
                  <span className="text-xs text-dim">
                    {g.jobs.length} job{g.jobs.length === 1 ? '' : 's'}: {[...new Set(g.jobs.map((j) => KIND_LABEL[j.kind] ?? j.kind))].join(', ')} · {projects.join(', ')} · last {ago(g.jobs[0].updatedAt, now)}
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
        )}
        {data.failed.length > 0 && <p className="text-xs text-dim">Fix the cause first (a missing key, a removed repo), then retry: retried jobs start again with 5 fresh tries.</p>}
      </section>

      <section aria-labelledby="day-h" className={CARD}>
        <h2 id="day-h" className={H2}>
          Last 24 hours
        </h2>
        {data.last24h.length === 0 ? (
          <p className="text-sm text-dim">No job finished in the last 24 hours.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-dim">
              <tr>
                <th scope="col" className="py-1 font-medium">Job</th>
                <th scope="col" className="py-1 text-right font-medium">Done</th>
                <th scope="col" className="py-1 text-right font-medium">Gave up</th>
              </tr>
            </thead>
            <tbody>
              {data.last24h.map((r) => (
                <tr key={r.kind} className="border-t border-line">
                  <td className="py-1.5 text-xs">{KIND_LABEL[r.kind] ?? r.kind}</td>
                  <td className="mono py-1.5 text-right text-xs">{r.done}</td>
                  <td className={`mono py-1.5 text-right text-xs ${r.failed ? 'text-st-stuck' : 'text-dim'}`}>{r.failed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
