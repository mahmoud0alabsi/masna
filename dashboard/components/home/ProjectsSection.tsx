'use client';

// Every project on this computer under the Inbox of all of them: how each one is, what it is doing
// and what it did this week, with the two things that act on all of them at once (check GitHub
// now, stop auto-merging everywhere).

import { LayoutGrid, Rows3 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { LedgerView, ProjectSummary, SpendView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { usd } from '../../lib/format';
import { factoryLive, sortProjects } from '../../lib/projects';
import { COMPUTER_SETTINGS, insightsHref, QUEUE_SECTION } from '../../lib/route';
import { readView, VIEW_KEY } from '../../lib/viewPref';
import { ConfirmDialog } from '../ConfirmDialog';
import { useSession } from '../LiveProvider';
import { Button } from '../ui/button';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';
import { useApi } from '../useApi';
import { ProjectCards } from './ProjectCards';
import { ProjectList } from './ProjectList';

type View = 'list' | 'cards';

function ViewSwitch({ view, onChange }: { view: View; onChange(v: View): void }) {
  return (
    <ToggleGroup type="single" value={view} onValueChange={(v) => v && onChange(v as View)} aria-label="Show projects as" className="rounded-md p-0.5 ring-1 ring-line ring-inset">
      <ToggleGroupItem value="list" aria-label="List" className="h-[26px] gap-1.5 rounded-sm px-2 text-xs text-dim hover:bg-transparent hover:text-ink data-[state=on]:bg-sunk data-[state=on]:text-ink">
        <Rows3 aria-hidden className="size-3.5" />
        List
      </ToggleGroupItem>
      <ToggleGroupItem value="cards" aria-label="Cards" className="h-[26px] gap-1.5 rounded-sm px-2 text-xs text-dim hover:bg-transparent hover:text-ink data-[state=on]:bg-sunk data-[state=on]:text-ink">
        <LayoutGrid aria-hidden className="size-3.5" />
        Cards
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

export function ProjectsSection({ projects, nowMs }: { projects: ProjectSummary[]; nowMs: number }) {
  const { session } = useSession();
  const spend = useApi<SpendView>('/api/spend', { runs: true });
  const ledger = useApi<LedgerView>('/api/ledger', { jobs: true });
  const [confirm, setConfirm] = useState<null | boolean>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ where: 'kill' | 'poll'; text: string; ok: boolean } | null>(null);
  const [view, setView] = useState<View>('list');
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

  const globalOn = projects.some((p) => p.killScope === 'global');
  const envOn = projects.some((p) => p.killScope === 'env');
  const can = session?.can;
  const enforcing = projects.some((p) => p.mode === 'enforce');

  const send = async (where: 'kill' | 'poll', path: string, body: object, okText: string) => {
    if (!session) return;
    setBusy(true);
    const r = await postAction(path, body, session.csrf);
    setBusy(false);
    setNote({ where, ok: r.ok, text: r.ok ? okText : (r.error ?? 'Masna refused.') });
  };

  const jc = ledger.data?.jobCounts ?? {};
  const s = spend.data?.summary;
  const sorted = sortProjects(projects);
  const live = factoryLive(projects, nowMs);

  return (
    <>
      <section aria-labelledby="projects-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
            <h2 id="projects-h" className="text-[13px] font-[550] text-ink">
              Projects
            </h2>
            <p className="text-[13px] text-dim">
              Pick a project to open its inbox, tasks and workflow.{' '}
              <span className="mono">
                {spend.error ? '' : s ? `${usd(s.total.usd)} spent this month` : ''}
              </span>
              {live && <span className={live.tone === 'stuck' ? 'text-bad' : ''}>{s ? ' · ' : ''}{live.label}</span>}
              {(jc.running ?? 0) + (jc.failed ?? 0) > 0 && (
                <>
                  {' · '}
                  <Link href={`${COMPUTER_SETTINGS}#${QUEUE_SECTION}`} className="hover:text-ink">
                    {jc.running ?? 0} jobs running, <span className={jc.failed ? 'text-bad' : ''}>{jc.failed ?? 0} gave up</span>
                  </Link>
                </>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <div className="flex flex-col items-end gap-1">
              <Button type="button" variant="outline" disabled={busy} onClick={() => send('poll', '/api/poll', {}, 'Checking every project now.')}>
                Check all projects now
              </Button>
              {note?.where === 'poll' && <span className={`text-xs ${note.ok ? 'text-dim' : 'text-bad'}`}>{note.text}</span>}
            </div>
            <div className="flex flex-col items-end gap-1">
              {!enforcing ? null : globalOn ? (
                can?.killOff ? (
                  <Button type="button" disabled={busy} onClick={() => setConfirm(false)}>
                    Resume auto-merging
                  </Button>
                ) : (
                  <span className="max-w-xs text-right text-xs text-dim">All auto-merging is stopped. Resume with masna kill off, or set MASNA_DASHBOARD_PASSWORD to resume from here.</span>
                )
              ) : envOn ? (
                <span className="max-w-xs text-right text-xs text-dim">Stopped by the MASNA_KILL_SWITCH env var.</span>
              ) : (
                can?.killOn && (
                  <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm(true)} className="text-bad ring-bad/50 hover:bg-bad-bg hover:ring-bad/50">
                    Stop all auto-merging
                  </Button>
                )
              )}
              {note?.where === 'kill' && <span className={`text-xs ${note.ok ? 'text-dim' : 'text-bad'}`}>{note.text}</span>}
            </div>
            <ViewSwitch view={view} onChange={pickView} />
          </div>
        </div>

        {view === 'cards' ? (
          <ProjectCards projects={sorted} nowMs={nowMs} />
        ) : (
          <ProjectList projects={sorted} nowMs={nowMs} />
        )}
        {s && (
          <p className="text-xs text-dim">
            Spend this month by project:{' '}
            {sorted.map((p, i) => (
              <span key={p.id}>
                {i > 0 && ' · '}
                <Link href={insightsHref(p.id)} className="underline decoration-line underline-offset-2 hover:text-ink">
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
    </>
  );
}
