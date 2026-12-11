'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { LedgerView, ProjectSummary, SpendView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { usd } from '../../lib/format';
import { ConfirmDialog } from '../ConfirmDialog';
import { useLive, useSession } from '../LiveProvider';
import { SignalBadge } from '../SignalBadge';
import { State } from '../State';
import { useApi } from '../useApi';

export const pHref = (id: string, rest = '') => `/p/${encodeURIComponent(id)}${rest}`;

function ProjectCard({ p }: { p: ProjectSummary }) {
  const calm = !p.signals.running && !p.signals.needsYou && !p.signals.brokeMain;
  const edge = p.signals.brokeMain ? 'border-l-coral' : p.signals.needsYou ? 'border-l-amber' : p.signals.running ? 'border-l-teal' : 'border-l-line';
  return (
    <Link
      href={pHref(p.id)}
      className={`group flex flex-col gap-3 rounded-lg border border-line border-l-[3px] ${edge} bg-panel p-4 transition-colors hover:bg-raise`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-mono text-base font-semibold">{p.id}</span>
        <span className="truncate text-xs text-dim">{p.repo}</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {p.signals.brokeMain > 0 && <SignalBadge signal="broke_main" label={`${p.signals.brokeMain} broke main`} />}
        {p.signals.needsYou > 0 && <SignalBadge signal="needs_person" label={`${p.signals.needsYou} need${p.signals.needsYou === 1 ? 's' : ''} you`} />}
        {p.signals.running > 0 && <SignalBadge signal="running" label={`${p.signals.running} running`} />}
        {calm && <span className="text-xs text-dim">Nothing in motion</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-dim">
        <span>{p.mode === 'enforce' ? 'Enforcing' : 'Observing'}</span>
        <span aria-hidden>·</span>
        <span>{p.tiersOn.length ? `Auto-merge: ${p.tiersOn.join(', ')}` : 'No auto-merge'}</span>
        {p.pipeline && (
          <>
            <span aria-hidden>·</span>
            <span>Builds tasks</span>
          </>
        )}
        {p.killed && p.mode === 'enforce' && (
          <span className="ml-auto rounded-full border border-coral/50 px-2 py-0.5 font-medium text-coral">
            {p.killScope === 'global' ? 'Stopped (all projects)' : p.killScope === 'env' ? 'Stopped by env' : 'Kill switch on'}
          </span>
        )}
      </div>
    </Link>
  );
}

function Stat({ label, value, href, tone }: { label: string; value: string; href?: string; tone?: string }) {
  const body = (
    <>
      <span className={`font-mono text-xl ${tone ?? ''}`}>{value}</span>
      <span className="text-xs text-dim">{label}</span>
    </>
  );
  return href ? (
    <Link href={href} className="flex flex-col rounded-md px-1 hover:bg-raise">
      {body}
    </Link>
  ) : (
    <div className="flex flex-col px-1">{body}</div>
  );
}

export function Home() {
  const { projects, projectsError } = useLive();
  const { session } = useSession();
  const spend = useApi<SpendView>('/api/spend', { runs: true });
  const ledger = useApi<LedgerView>('/api/ledger', { jobs: true });
  const [confirm, setConfirm] = useState<null | boolean>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ where: 'kill' | 'poll'; text: string; ok: boolean } | null>(null);

  const globalOn = Boolean(projects?.some((p) => p.killScope === 'global'));
  const envOn = Boolean(projects?.some((p) => p.killScope === 'env'));
  const can = session?.can;
  const enforcing = Boolean(projects?.some((p) => p.mode === 'enforce'));

  const send = async (where: 'kill' | 'poll', path: string, body: object, okText: string) => {
    if (!session) return;
    setBusy(true);
    const r = await postAction(path, body, session.csrf);
    setBusy(false);
    setNote({ where, ok: r.ok, text: r.ok ? okText : (r.error ?? 'The factory refused.') });
  };

  if (projectsError) return <State kind="error" text={projectsError} />;
  if (!projects) return <State kind="loading" text="Loading projects…" />;

  const jc = ledger.data?.jobCounts ?? {};
  const s = spend.data?.summary;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <section aria-label="Factory" className="flex flex-wrap items-end justify-between gap-4 rounded-lg border border-line bg-panel px-4 py-3">
        <div className="flex flex-wrap gap-6">
          <Stat label={`spent in ${s?.month ?? 'this month'}`} value={spend.error ? '—' : s ? usd(s.total.usd) : '…'} />
          <Stat label="jobs queued" value={String(jc.queued ?? 0)} href="/ledger" />
          <Stat label="jobs running" value={String(jc.running ?? 0)} href="/ledger" tone={jc.running ? 'text-teal' : ''} />
          <Stat label="jobs failed" value={String(jc.failed ?? 0)} href="/ledger" tone={jc.failed ? 'text-coral' : ''} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-col items-end gap-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => send('poll', '/api/poll', {}, 'Checking every project now.')}
              className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise disabled:opacity-50"
            >
              Check all projects now
            </button>
            {note?.where === 'poll' && <span className={`text-xs ${note.ok ? 'text-dim' : 'text-coral'}`}>{note.text}</span>}
          </div>
          <div className="flex flex-col items-end gap-1">
            {!enforcing ? null : globalOn ? (
              can?.killOff ? (
                <button type="button" disabled={busy} onClick={() => setConfirm(false)} className="rounded-md bg-teal px-3 py-1.5 text-sm font-medium text-bg disabled:opacity-50">
                  Resume auto-merging
                </button>
              ) : (
                <span className="max-w-xs text-right text-xs text-dim">All auto-merging is stopped. Resume with factory kill off, or set FACTORY_DASHBOARD_PASSWORD to resume from here.</span>
              )
            ) : envOn ? (
              <span className="max-w-xs text-right text-xs text-dim">Stopped by the FACTORY_KILL_SWITCH env var.</span>
            ) : (
              can?.killOn && (
                <button type="button" disabled={busy} onClick={() => setConfirm(true)} className="rounded-md border border-coral/60 px-3 py-1.5 text-sm font-medium text-coral hover:bg-coral/10 disabled:opacity-50">
                  Stop all auto-merging
                </button>
              )
            )}
            {note?.where === 'kill' && <span className={`text-xs ${note.ok ? 'text-dim' : 'text-coral'}`}>{note.text}</span>}
          </div>
        </div>
      </section>

      <section aria-labelledby="projects-h" className="flex flex-col gap-3">
        <h1 id="projects-h" className="text-lg font-semibold">
          Projects
        </h1>
        {projects.length === 0 ? (
          <State kind="empty" text="No projects yet. Add one with:">
            <code className="mt-2 block font-mono text-ink">factory project add &lt;id&gt; --repo owner/name</code>
          </State>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {projects.map((p) => (
              <ProjectCard key={p.id} p={p} />
            ))}
          </div>
        )}
        {s && projects.length > 0 && (
          <p className="text-xs text-dim">
            Spend by project:{' '}
            {projects.map((p, i) => (
              <span key={p.id}>
                {i > 0 && ' · '}
                <Link href={pHref(p.id, '/spend')} className="underline decoration-line underline-offset-2 hover:text-ink">
                  {p.id} {usd(s.byProject[p.id]?.usd ?? 0)}
                </Link>
              </span>
            ))}
          </p>
        )}
      </section>

      <ConfirmDialog
        open={confirm !== null}
        title={confirm ? 'Stop all auto-merging?' : 'Resume auto-merging?'}
        body={
          confirm
            ? 'No project will merge on its own until someone resumes. The gate keeps judging and posting.'
            : 'Projects go back to their own settings: tiers that are on will merge again.'
        }
        confirmLabel={confirm ? 'Stop all auto-merging' : 'Resume'}
        danger={Boolean(confirm)}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          const on = Boolean(confirm);
          setConfirm(null);
          void send('kill', '/api/kill', { project: '*', on }, on ? 'All auto-merging is stopped.' : 'Auto-merging resumed.');
        }}
      />
    </div>
  );
}
