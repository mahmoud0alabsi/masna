'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { PrFilter, PrListView, PrRow, ProjectHealthView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { approveBlocked } from '../../lib/approve';
import { ago } from '../../lib/format';
import type { Tone } from '../../lib/projects';
import { reasonText, RISK_LABEL, whyItWaits } from '../../lib/reasons';
import { plural, safeHttp } from '../../lib/words';
import { Graduation } from '../Graduation';
import { useProjects, useSession } from '../LiveProvider';
import { State } from '../State';
import { StatusLight } from '../StatusLight';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';
import { useRoute } from '../useRoute';
import { ApproveMergeDialog, type ApproveItem } from '../pr/ApproveMergeDialog';

const FILTERS: { key: PrFilter; label: string }[] = [
  { key: 'open', label: 'Open' },
  { key: 'needs_you', label: 'Needs you' },
  { key: 'auto_merging', label: 'Auto-merging' },
  { key: 'ci_failing', label: 'CI failing' },
  { key: 'merged_7d', label: 'Merged in 7 days' },
  { key: 'all', label: 'All' },
];

const INNER = 'relative z-10 underline underline-offset-2 hover:text-ink';

export function HealthLine({ health, now }: { health: ProjectHealthView; now: number }) {
  const parts: { text: string; bad?: boolean }[] = [];
  if (health.inFlight) parts.push({ text: `Checking ${plural(health.inFlight, 'PR')}…` });
  else if (!health.poll) parts.push({ text: 'Not checked since the service started.' });
  else if (!health.poll.ok) parts.push({ text: `Last check failed ${ago(health.poll.at, now)}: ${health.poll.error ?? 'unknown error'}`, bad: true });
  else parts.push({ text: `Checked GitHub ${ago(health.poll.at, now)}: ${plural(health.poll.openPrs ?? 0, 'open PR')}.` });
  if (!health.readTokenSet) parts.push({ text: 'Read token missing (set the env var named in token_env).', bad: true });
  if (health.writeTokenSet === false) parts.push({ text: 'Write token missing (set the env var named in write_token_env).', bad: true });
  if (health.failedJobs) parts.push({ text: `${plural(health.failedJobs, 'failed job')} in the queue.`, bad: true });
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {parts.map((p) => (
        <span key={p.text} className={p.bad ? 'text-st-stuck' : 'text-dim'}>
          {p.text}
        </span>
      ))}
    </p>
  );
}

/** Where a PR stands, as a light with words. */
function standing(r: PrRow): { tone: Tone; label: string } {
  if (r.outcome?.state === 'merged') return { tone: 'done', label: 'Merged' };
  if (r.outcome?.state === 'closed') return { tone: 'idle', label: 'Closed' };
  switch (r.decision.verdict) {
    case 'needs_human':
      return { tone: 'needs', label: 'Needs you' };
    case 'would_auto_merge':
      return r.mergesAlone ? { tone: 'done', label: 'Auto-merging' } : { tone: 'needs', label: 'Needs you' };
    case 'blocked':
      return { tone: 'stuck', label: 'CI failing' };
    case 'pending':
      return { tone: 'working', label: 'Waiting on CI' };
    default:
      return { tone: 'idle', label: 'Not ready' };
  }
}

const CI_WORD = { passing: 'Passing', failing: 'Failing', running: 'Running' } as const;
const CI_TONE: Record<keyof typeof CI_WORD, Tone> = { passing: 'done', failing: 'stuck', running: 'working' };

function Ci({ r }: { r: PrRow }) {
  if (!r.ci) return r.ciLive ? <span title="GitHub lists no CI checks for this commit">None</span> : <span title="No checks read yet">—</span>;
  return (
    <span title={r.ciLive ? undefined : 'Checks unavailable, showing the last known result'}>
      <StatusLight tone={CI_TONE[r.ci]} label={`${CI_WORD[r.ci]}${r.ciLive ? '' : '*'}`} />
    </span>
  );
}

const COLS = 'md:grid-cols-[1.25rem_minmax(0,1.3fr)_minmax(0,1fr)_4rem_6rem_4.5rem_10rem]';
const RISK_PILL: Record<string, string> = { high: 'bg-st-stuck/10 text-st-stuck', medium: 'bg-amber/15 text-st-needs', low: 'bg-st-done/10 text-st-done' };
const BTN = 'relative z-10 inline-flex h-8 items-center rounded-md border border-line bg-panel px-3 text-sm font-medium hover:bg-raise';

const isOpenRow = (r: PrRow) => !r.outcome || r.outcome.state === 'open';
const blockedOf = (r: PrRow) => approveBlocked({ open: isOpenRow(r), verdict: r.decision.verdict, ci: r.ci });
const itemOf = (r: PrRow): ApproveItem => ({ pr: r.decision.prNumber, title: r.decision.title, headSha: r.decision.headSha, risk: (RISK_LABEL[r.decision.finalTier as keyof typeof RISK_LABEL] ?? r.decision.finalTier).toLowerCase() });

interface RowMerge {
  /** Merging from the dashboard is allowed in this project for this person. */
  on: boolean;
  selected: boolean;
  toggle: () => void;
  approve: () => void;
}

function Row({ r, project, now, m }: { r: PrRow; project: string; now: number; m: RowMerge }) {
  const d = r.decision;
  const s = standing(r);
  const enc = encodeURIComponent(project);
  const why = whyItWaits(r);
  const all = r.reasons.map(reasonText).filter(Boolean).join('\n');
  const gh = safeHttp(d.url);
  const open = isOpenRow(r);
  const blocked = blockedOf(r);
  return (
    <li className={`relative grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-1.5 border-b border-line px-5 py-3.5 last:border-b-0 hover:bg-raise/60 md:items-center ${COLS} ${m.selected ? 'bg-amber/5' : ''}`}>
      <span className="hidden md:block">
        {m.on && blocked === null && (
          <input type="checkbox" checked={m.selected} onChange={m.toggle} aria-label={`Select #${d.prNumber}`} className="relative z-10 size-4 cursor-pointer accent-[var(--color-ink)]" />
        )}
      </span>
      <div className="flex min-w-0 flex-col">
        <Link
          href={`/p/${enc}/prs/${d.prNumber}`}
          className="truncate font-semibold text-ink after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-st-working"
        >
          {d.title}
        </Link>
        <span className="mono flex flex-wrap gap-x-2 text-xs text-dim">
          #{d.prNumber} ·{' '}
          {r.taskId !== null ? (
            <Link href={`/p/${enc}/tasks/${r.taskId}`} className={INNER}>
              task #{r.taskId}
            </Link>
          ) : (
            <span>by {d.author}</span>
          )}
        </span>
      </div>
      <span className="truncate text-sm" title={all || undefined}>
        <span className="sr-only">Why: </span>
        {open ? why : <StatusLight tone={s.tone} label={s.label} />}
      </span>
      <span className="flex flex-wrap items-center gap-x-4 gap-y-1 md:contents">
        <span>
          <span className="sr-only">Risk: </span>
          <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${RISK_PILL[d.finalTier] ?? 'bg-raise'}`}>{RISK_LABEL[d.finalTier as keyof typeof RISK_LABEL] ?? d.finalTier}</span>
        </span>
        <span className="text-sm">
          <span className="sr-only">CI: </span>
          <Ci r={r} />
        </span>
        <span className="text-sm text-dim" title={`Decided for commit ${d.headSha.slice(0, 7)}`}>
          {ago(d.createdAt, now)}
        </span>
      </span>
      <span className="flex gap-2 md:justify-end">
        {gh && (
          <a href={`${gh}/files`} target="_blank" rel="noreferrer" className={BTN}>
            Diff
          </a>
        )}
        {m.on && open && (d.verdict === 'needs_human' || d.verdict === 'would_auto_merge') ? (
          <button type="button" onClick={m.approve} disabled={blocked !== null} title={blocked ?? 'Approve and merge'} className={`${BTN} border-amber text-st-needs hover:bg-amber/10 disabled:cursor-not-allowed disabled:border-line disabled:text-dim disabled:hover:bg-panel`}>
            Approve
          </button>
        ) : (
          gh &&
          open &&
          d.verdict === 'needs_human' && (
            <a href={gh} target="_blank" rel="noreferrer" className={BTN} title="Approve and merge it on GitHub">
              Review
            </a>
          )
        )}
      </span>
    </li>
  );
}

export function PrList() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const [filter, setFilter] = useQueryParam('filter', 'open');
  const { session } = useSession();
  const projects = useProjects();
  const now = useNow(30_000);
  const enc = project ? encodeURIComponent(project) : '';
  const { data, error } = useApi<PrListView>(project ? `/api/projects/${enc}/prs?filter=${encodeURIComponent(filter)}` : null, { project: project ?? undefined, jobs: true });
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [confirm, setConfirm] = useState<ApproveItem[] | null>(null);

  if (!route) return <State kind="loading" layout="list" />;
  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Loading pull requests…" layout="list" />;

  const pollNow = async () => {
    if (!session) return;
    const r = await postAction('/api/poll', { project }, session.csrf);
    setNote({ ok: r.ok, text: r.ok ? 'Checking now.' : (r.error ?? 'The factory refused.') });
  };
  const projectRepo = projects?.find((p) => p.id === project)?.repo;
  const anyStale = data.rows.some((r) => r.ci && !r.ciLive);
  const mergeOn = Boolean(session?.can.merge) && !data.mergeBlocked;
  const ready = mergeOn ? data.rows.filter((r) => blockedOf(r) === null) : [];
  // Only rows still on screen and still ready count as selected.
  const chosen = ready.filter((r) => picked.has(r.decision.prNumber));
  const toggle = (n: number) => setPicked((s) => {
    const next = new Set(s);
    if (next.has(n)) next.delete(n);
    else next.add(n);
    return next;
  });
  const allOn = ready.length > 0 && chosen.length === ready.length;

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Pull requests</h1>
          <p className="text-sm text-dim">Every open PR on {projectRepo ?? 'the repository'} and what the gate decided.</p>
          <HealthLine health={data.health} now={now} />
        </div>
        <div className="flex flex-col items-end gap-1">
          <button type="button" onClick={pollNow} disabled={data.health.inFlight > 0} className="rounded-md border border-line bg-panel px-3 py-1.5 text-sm font-medium hover:bg-raise disabled:opacity-50">
            {data.health.inFlight ? 'Checking…' : 'Check GitHub now'}
          </button>
          {note && <span className={`text-xs ${note.ok ? 'text-dim' : 'text-st-stuck'}`}>{note.text}</span>}
        </div>
      </div>

      <ToggleGroup type="single" value={data.filter} onValueChange={(v) => v && setFilter(v)} spacing={1} aria-label="Show pull requests" className="flex flex-wrap justify-start gap-1.5">
        {FILTERS.map((f) => (
          <ToggleGroupItem
            key={f.key}
            value={f.key}
            className="h-8 rounded-full border border-line bg-panel px-3.5 text-sm text-ink hover:bg-raise data-[state=on]:border-ink data-[state=on]:bg-ink data-[state=on]:text-bg"
          >
            {f.label} {data.counts[f.key]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      {data.rows.length === 0 ? (
        <State kind="empty" text="No PRs match this filter." />
      ) : (
        <div className="overflow-hidden rounded-xl border border-line bg-panel">
          <div className={`hidden gap-x-4 border-b border-line px-5 py-2.5 text-xs font-medium text-dim md:grid ${COLS}`}>
            <span>
              {ready.length > 0 && (
                <input
                  type="checkbox"
                  checked={allOn}
                  onChange={() => setPicked(allOn ? new Set() : new Set(ready.map((r) => r.decision.prNumber)))}
                  aria-label="Select every PR ready to merge"
                  className="size-4 cursor-pointer accent-[var(--color-ink)]"
                />
              )}
            </span>
            <span aria-hidden>Pull request</span>
            <span>{data.filter === 'needs_you' ? 'Why it waits for you' : 'Where it stands'}</span>
            <span>Risk</span>
            <span>CI</span>
            <span>Age</span>
            <span />
          </div>
          <ul aria-label="Pull requests">
            {data.rows.map((r) => (
              <Row
                key={r.decision.prNumber}
                r={r}
                project={data.project}
                now={now}
                m={{ on: mergeOn, selected: picked.has(r.decision.prNumber), toggle: () => toggle(r.decision.prNumber), approve: () => setConfirm([itemOf(r)]) }}
              />
            ))}
          </ul>
        </div>
      )}
      {anyStale && <p className="text-xs text-dim">* Checks unavailable, showing the last known result.</p>}
      {session?.can.merge && data.mergeBlocked && data.counts.needs_you > 0 && <p className="text-xs text-dim">Approve and merge is off here. {data.mergeBlocked}</p>}

      {chosen.length > 0 && (
        <div role="region" aria-label="Selected pull requests" className="sticky bottom-4 z-20 mx-auto flex items-center gap-3 rounded-xl border border-line bg-ink py-2 pr-2 pl-4 text-sm text-bg shadow-lg">
          <span className="font-medium">{plural(chosen.length, 'PR')} selected</span>
          <button type="button" onClick={() => setPicked(new Set())} className="rounded-md px-2.5 py-1.5 text-bg/80 hover:text-bg">
            Clear
          </button>
          <button type="button" onClick={() => setConfirm(chosen.map(itemOf))} className="rounded-md bg-amber px-3 py-1.5 font-semibold text-on-accent hover:opacity-90">
            Approve and merge {chosen.length}
          </button>
        </div>
      )}
      <ApproveMergeDialog
        project={data.project}
        items={confirm ?? []}
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        onDone={(accepted) => setPicked((s) => new Set([...s].filter((n) => !accepted.includes(n))))}
      />

      <section aria-labelledby="grad-h" className="flex flex-col gap-2 rounded-xl border border-line bg-panel p-5">
        <h2 id="grad-h" className="text-sm font-semibold">
          Towards real auto-merge
        </h2>
        <p className="text-xs text-dim">
          {plural(data.report.decisions, 'decision')} recorded
          {data.report.mergedNeedsHuman ? ` · ${plural(data.report.mergedNeedsHuman, 'PR')} sent to review then merged` : ''}.
        </p>
        <Graduation tiers={data.report.tiers} missedAutomation={data.report.missedAutomation} />
      </section>
    </div>
  );
}
