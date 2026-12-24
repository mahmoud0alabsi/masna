'use client';

import { LayoutGrid, Rows3 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { LedgerView, SpendView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { usd } from '../../lib/format';
import { factoryLive, sortProjects } from '../../lib/projects';
import { readView, VIEW_KEY } from '../../lib/viewPref';
import { ConfirmDialog } from '../ConfirmDialog';
import { useLive, useSession } from '../LiveProvider';
import { GetStarted } from '../home/GetStarted';
import { ProjectCards } from '../home/ProjectCards';
import { ProjectList } from '../home/ProjectList';
import { pHref } from '../home/shared';
import { State } from '../State';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';
import { useApi } from '../useApi';
import { useNow } from '../useNow';

export { pHref } from '../home/shared';

type View = 'list' | 'cards';

function ViewSwitch({ view, onChange }: { view: View; onChange(v: View): void }) {
  return (
    <ToggleGroup type="single" value={view} onValueChange={(v) => v && onChange(v as View)} aria-label="Show projects as" className="rounded-md border border-line p-0.5">
      <ToggleGroupItem value="list" aria-label="List" className="h-7 gap-1.5 rounded px-2 text-xs text-dim hover:bg-transparent hover:text-ink data-[state=on]:bg-raise data-[state=on]:text-ink">
        <Rows3 aria-hidden className="size-3.5" />
        List
      </ToggleGroupItem>
      <ToggleGroupItem value="cards" aria-label="Cards" className="h-7 gap-1.5 rounded px-2 text-xs text-dim hover:bg-transparent hover:text-ink data-[state=on]:bg-raise data-[state=on]:text-ink">
        <LayoutGrid aria-hidden className="size-3.5" />
        Cards
      </ToggleGroupItem>
    </ToggleGroup>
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
  const [view, setView] = useState<View>('list');
  const nowMs = useNow(15_000);
  useEffect(() => {
    try {
      setView(readView(localStorage.getItem(VIEW_KEY)));
    } catch {
      /* storage blocked: stay on the list */
    }
  }, []);
  const pickView = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* storage blocked: the choice lasts for this visit */
    }
  };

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
  if (!projects) return <State kind="loading" text="Loading projects…" layout="list" />;

  const jc = ledger.data?.jobCounts ?? {};
  const s = spend.data?.summary;
  const sorted = sortProjects(projects);
  const live = factoryLive(projects, nowMs);

  return (
    <div className="flex flex-col gap-6">
      <GetStarted />
      <section aria-labelledby="projects-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
            <h1 id="projects-h" className="text-2xl font-semibold tracking-tight">
              Projects
            </h1>
            <p className="text-dim">
              Pick a project to see its workflow, tasks and pull requests.{' '}
              <span className="mono">
                {spend.error ? '' : s ? `${usd(s.total.usd)} spent this month` : ''}
              </span>
              {live && <span className={live.tone === 'stuck' ? 'text-st-stuck' : ''}>{s ? ' · ' : ''}{live.label}</span>}
              {(jc.running ?? 0) + (jc.failed ?? 0) > 0 && (
                <>
                  {' · '}
                  <Link href="/queue" className="hover:text-ink">
                    {jc.running ?? 0} jobs running, <span className={jc.failed ? 'text-st-stuck' : ''}>{jc.failed ?? 0} gave up</span>
                  </Link>
                </>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <div className="flex flex-col items-end gap-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => send('poll', '/api/poll', {}, 'Checking every project now.')}
                className="h-9 rounded-lg border border-line bg-panel px-3.5 text-sm font-medium hover:bg-raise disabled:opacity-50"
              >
                Check all projects now
              </button>
              {note?.where === 'poll' && <span className={`text-xs ${note.ok ? 'text-dim' : 'text-st-stuck'}`}>{note.text}</span>}
            </div>
            <div className="flex flex-col items-end gap-1">
              {!enforcing ? null : globalOn ? (
                can?.killOff ? (
                  <button type="button" disabled={busy} onClick={() => setConfirm(false)} className="h-9 rounded-lg bg-teal px-3.5 text-sm font-medium text-bg disabled:opacity-50">
                    Resume auto-merging
                  </button>
                ) : (
                  <span className="max-w-xs text-right text-xs text-dim">All auto-merging is stopped. Resume with masna kill off, or set MASNA_DASHBOARD_PASSWORD to resume from here.</span>
                )
              ) : envOn ? (
                <span className="max-w-xs text-right text-xs text-dim">Stopped by the MASNA_KILL_SWITCH env var.</span>
              ) : (
                can?.killOn && (
                  <button type="button" disabled={busy} onClick={() => setConfirm(true)} className="h-9 rounded-lg border border-st-stuck/50 bg-panel px-3.5 text-sm font-medium text-st-stuck hover:bg-st-stuck/10 disabled:opacity-50">
                    Stop all auto-merging
                  </button>
                )
              )}
              {note?.where === 'kill' && <span className={`text-xs ${note.ok ? 'text-dim' : 'text-st-stuck'}`}>{note.text}</span>}
            </div>
            {projects.length > 0 && <ViewSwitch view={view} onChange={pickView} />}
          </div>
        </div>

        {projects.length === 0 ? (
          <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-line bg-panel px-5 py-8">
            <h2 className="text-base font-semibold">Add your first project</h2>
            <p className="text-sm text-dim">Point the factory at a GitHub repository.</p>
            {can?.config && (
              <Link href="/settings#projects" className="inline-flex h-8 items-center rounded-md border border-line bg-bg px-3 text-sm font-medium hover:bg-raise">
                Add project
              </Link>
            )}
            {!session?.desktop && <code className="code rounded-md border border-line bg-bg px-3 py-2 text-sm text-ink">masna project add &lt;id&gt; --repo owner/name</code>}
          </div>
        ) : view === 'cards' ? (
          <ProjectCards projects={sorted} nowMs={nowMs} />
        ) : (
          <ProjectList projects={sorted} nowMs={nowMs} />
        )}
        {s && projects.length > 0 && (
          <p className="text-xs text-dim">
            Spend this month by project:{' '}
            {sorted.map((p, i) => (
              <span key={p.id}>
                {i > 0 && ' · '}
                <Link href={pHref(p.id, '/spend')} className="underline decoration-line underline-offset-2 hover:text-ink">
                  {p.id} <span className="mono">{usd(s.byProject[p.id]?.usd ?? 0)}</span>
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
