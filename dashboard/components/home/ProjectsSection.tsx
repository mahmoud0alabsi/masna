'use client';

// Every project on this computer, beside the Inbox of all of them: one line each saying whether it
// needs you, what runs and whether something is wrong, and a row opens that project's Inbox. What
// acts on all of them at once (check GitHub now, stop auto-merging everywhere) is behind one menu.

import { Ellipsis, Plus, RefreshCw, SlidersHorizontal, Square, Play } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ProjectSummary, SpendView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { ago, usd } from '../../lib/format';
import { projectMarks, runsText, shownProjects, sortProjects, type ProjectMark } from '../../lib/projects';
import { COMPUTER_SETTINGS, inboxHref } from '../../lib/route';
import { projectSetupProblem } from '../../lib/setup';
import { ConfirmDialog } from '../ConfirmDialog';
import { useSession } from '../LiveProvider';
import { Initial } from '../ProjectSwitcher';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu';
import { useApi } from '../useApi';
import { useSetupReport } from './setup/useSetupReport';

const MARK_INK: Record<ProjectMark['tone'], string> = { you: 'text-you', agent: 'text-agent', masna: 'text-masna', bad: 'text-bad', off: 'text-faint' };
const MARK_DOT: Record<ProjectMark['tone'], string> = { you: 'bg-you', agent: 'bg-agent', masna: 'bg-masna', bad: 'bg-bad', off: 'bg-faint' };
/** A row has room for this many marks at most; all of them are in its tooltip. */
const MARKS = 2;

function Row({ p, marks, at, now }: { p: ProjectSummary; marks: ProjectMark[]; at?: string; now: number }) {
  const said = [p.repo, ...marks.map((m) => m.text), runsText(p)].join(' · ');
  return (
    <li>
      <Link href={inboxHref(p.id)} title={said} className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] hover:bg-sunk/60 focus-visible:-outline-offset-2 max-md:h-11">
        <Initial id={p.id} small />
        <span className="min-w-0 shrink truncate font-medium text-ink">{p.id}</span>
        {/* The repository only where the row is long enough for it; the tooltip always has it. */}
        <span className="code hidden min-w-0 flex-1 truncate text-xs text-faint @[460px]:block">{p.repo}</span>
        <span className="ml-auto flex shrink-0 items-center gap-3 text-xs">
          {/* The most pressing mark always; a second where the row is long enough, else how many more there are. */}
          {marks.slice(0, MARKS).map((m, i) => (
            <span key={m.text} className={`items-center gap-1.5 font-medium ${MARK_INK[m.tone]} ${i === 0 ? 'flex' : 'hidden @[460px]:flex'}`}>
              <span aria-hidden className={`size-1.5 rounded-full ${MARK_DOT[m.tone]}`} />
              {m.text}
            </span>
          ))}
          {marks.length > 1 && (
            <span aria-hidden className="-ml-1.5 text-faint @[460px]:hidden">
              +{marks.length - 1}
            </span>
          )}
          {at && (
            <span className="mono w-[4.5em] text-right text-faint">
              <span className="sr-only">Last change </span>
              {ago(at, now).replace(' ago', '')}
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}

export function ProjectsSection({
  projects,
  nowMs,
  activity = {},
  limit,
  className = '',
}: {
  projects: ProjectSummary[];
  nowMs: number;
  /** When each project last changed, by id. */
  activity?: Record<string, string>;
  /** Where the list stands above the Inbox it shows this many, and the rest on request. */
  limit?: number;
  className?: string;
}) {
  const { session } = useSession();
  const router = useRouter();
  const { report } = useSetupReport('', true);
  const spend = useApi<SpendView>('/api/spend', { runs: true });
  const [confirm, setConfirm] = useState<null | boolean>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
  const [open, setOpen] = useState(false);

  const globalOn = projects.some((p) => p.killScope === 'global');
  const envOn = projects.some((p) => p.killScope === 'env');
  const can = session?.can;
  const enforcing = projects.some((p) => p.mode === 'enforce');

  const send = async (path: string, body: object, okText: string) => {
    if (!session) return;
    setBusy(true);
    const r = await postAction(path, body, session.csrf);
    setBusy(false);
    setNote({ ok: r.ok, text: r.ok ? okText : (r.error ?? 'Masna refused.') });
  };

  const { rows, more } = shownProjects(sortProjects(projects), limit, open);
  const merged = projects.reduce((n, p) => n + p.week.merged, 0);
  const month = spend.data?.summary.total.usd;
  // What is stopped for every project is a state, so it is said here and not only in the menu.
  const stopped = !enforcing ? null : globalOn ? (can?.killOff ? 'All auto-merging is stopped.' : 'All auto-merging is stopped. Resume with masna kill off, or set MASNA_DASHBOARD_PASSWORD to resume from here.') : envOn ? 'Auto-merging is stopped by the MASNA_KILL_SWITCH env var.' : null;

  return (
    <section aria-labelledby="projects-h" className={`@container flex flex-col ${className}`}>
      <div className="flex items-center gap-2 px-2.5 pt-3 pb-[5px]">
        <h2 id="projects-h" className="flex items-center gap-2 text-xs font-medium text-dim">
          Projects
          <span className="font-normal text-faint">{projects.length}</span>
        </h2>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="Actions for all projects" disabled={busy} className="sf-tap -my-1 ml-auto grid size-6 place-items-center rounded-md text-faint hover:bg-sunk hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-masna data-[state=open]:bg-sunk data-[state=open]:text-ink">
            <Ellipsis aria-hidden className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuItem onSelect={() => void send('/api/poll', {}, 'Checking every project now.')}>
              <RefreshCw aria-hidden />
              Check all projects now
            </DropdownMenuItem>
            {enforcing && globalOn && can?.killOff && (
              <DropdownMenuItem onSelect={() => setConfirm(false)}>
                <Play aria-hidden />
                Resume auto-merging
              </DropdownMenuItem>
            )}
            {enforcing && !globalOn && !envOn && can?.killOn && (
              <DropdownMenuItem variant="destructive" onSelect={() => setConfirm(true)}>
                <Square aria-hidden />
                Stop all auto-merging…
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => router.push(`${COMPUTER_SETTINGS}#projects`)}>
              <Plus aria-hidden />
              Add project
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => router.push(COMPUTER_SETTINGS)}>
              <SlidersHorizontal aria-hidden />
              Settings for this computer
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {stopped && <p className="px-2.5 pb-1.5 text-xs text-bad">{stopped}</p>}
      <ul className="flex flex-col gap-px">
        {rows.map((p) => (
          <Row key={p.id} p={p} marks={projectMarks(p, { setupProblem: projectSetupProblem(report, p.id) })} at={activity[p.id]} now={nowMs} />
        ))}
      </ul>
      {more > 0 && (
        <button type="button" onClick={() => setOpen(true)} className="sf-tap self-start rounded-md px-2.5 py-1 text-xs text-dim underline decoration-line-2 underline-offset-2 hover:text-ink">
          Show {more} more
        </button>
      )}
      <p className="hidden px-2.5 pt-2 text-xs text-faint xl:block">
        {merged} merged this week
        {month !== undefined && !spend.error && (
          <>
            {' · '}
            <span className="mono">{usd(month)}</span> spent this month
          </>
        )}
      </p>
      <p role="status" className={`px-2.5 pt-1 text-xs empty:hidden ${note?.ok === false ? 'text-bad' : 'text-dim'}`}>
        {note?.text}
      </p>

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
          void send('/api/kill', { project: '*', on }, on ? 'All auto-merging is stopped.' : 'Auto-merging resumed.');
        }}
      />
    </section>
  );
}
