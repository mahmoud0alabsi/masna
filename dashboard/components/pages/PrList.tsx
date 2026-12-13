'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { PrFilter, PrListView, PrRow, ProjectHealthView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { ago } from '../../lib/format';
import type { Tone } from '../../lib/projects';
import { reasonText, RISK_LABEL, whyItWaits } from '../../lib/reasons';
import { plural, VERDICT_LABELS } from '../../lib/words';
import { Graduation } from '../Graduation';
import { useSession } from '../LiveProvider';
import { State } from '../State';
import { StatusLight } from '../StatusLight';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';
import { useRoute } from '../useRoute';

const FILTERS: { key: PrFilter; label: string }[] = [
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
      return { tone: 'done', label: 'Auto-merging' };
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

const CELL = 'text-xs text-dim md:text-sm';

function Row({ r, project, now }: { r: PrRow; project: string; now: number }) {
  const d = r.decision;
  const s = standing(r);
  const enc = encodeURIComponent(project);
  const why = whyItWaits(r);
  const all = r.reasons.map(reasonText).filter(Boolean).join('\n');
  return (
    <li className="relative grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-1.5 border-b border-line px-4 py-3 last:border-b-0 hover:bg-raise/50 md:grid-cols-[8rem_minmax(0,1.2fr)_3rem_6rem_7.5rem_minmax(0,1fr)_4.5rem] md:items-center">
      <StatusLight tone={s.tone} label={s.label} pulse={s.tone === 'working'} className="text-xs md:text-sm" />
      <div className="flex min-w-0 flex-col">
        <Link
          href={`/p/${enc}/prs/${d.prNumber}`}
          className="truncate text-sm font-medium text-ink after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-st-working"
        >
          <span className="mono text-dim">#{d.prNumber}</span> {d.title}
        </Link>
        <span className="flex flex-wrap gap-x-2 text-xs text-dim">
          {r.taskId !== null ? (
            <Link href={`/p/${enc}/tasks/${r.taskId}`} className={`mono ${INNER}`}>
              Task #{r.taskId}
            </Link>
          ) : (
            <span>by {d.author}</span>
          )}
        </span>
      </div>
      <span className="flex flex-wrap items-center gap-x-4 gap-y-1 md:contents">
        <span className={CELL}>
          <span className="md:sr-only">Risk </span>
          {RISK_LABEL[d.finalTier as keyof typeof RISK_LABEL] ?? d.finalTier}
        </span>
        <span className={CELL}>
          <span className="sr-only">CI: </span>
          <Ci r={r} />
        </span>
        <span className={CELL}>
          <span className="sr-only">Gate: </span>
          {VERDICT_LABELS[d.verdict as keyof typeof VERDICT_LABELS] ?? d.verdict}
        </span>
      </span>
      <span className="truncate text-xs text-ink md:text-sm" title={all || undefined}>
        <span className="sr-only">Why it waits: </span>
        {why}
      </span>
      <span className="mono text-xs text-dim md:text-right" title={`Decided for commit ${d.headSha.slice(0, 7)}`}>
        {ago(d.createdAt, now)}
      </span>
    </li>
  );
}

export function PrList() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const [filter, setFilter] = useQueryParam('filter', 'needs_you');
  const { session } = useSession();
  const now = useNow(30_000);
  const enc = project ? encodeURIComponent(project) : '';
  const { data, error } = useApi<PrListView>(project ? `/api/projects/${enc}/prs?filter=${encodeURIComponent(filter)}` : null, { project: project ?? undefined, jobs: true });
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  if (!route) return <State kind="loading" />;
  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Loading pull requests…" />;

  const pollNow = async () => {
    if (!session) return;
    const r = await postAction('/api/poll', { project }, session.csrf);
    setNote({ ok: r.ok, text: r.ok ? 'Checking now.' : (r.error ?? 'The factory refused.') });
  };
  const anyStale = data.rows.some((r) => r.ci && !r.ciLive);

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold">Pull requests</h1>
          <HealthLine health={data.health} now={now} />
        </div>
        <div className="flex flex-col items-end gap-1">
          <button type="button" onClick={pollNow} disabled={data.health.inFlight > 0} className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise disabled:opacity-50">
            {data.health.inFlight ? 'Checking…' : 'Check now'}
          </button>
          {note && <span className={`text-xs ${note.ok ? 'text-dim' : 'text-st-stuck'}`}>{note.text}</span>}
        </div>
      </div>

      <ToggleGroup type="single" value={data.filter} onValueChange={(v) => v && setFilter(v)} aria-label="Show pull requests" className="flex flex-wrap justify-start gap-1">
        {FILTERS.map((f) => (
          <ToggleGroupItem
            key={f.key}
            value={f.key}
            className="h-7 rounded-full border border-line px-3 text-sm text-dim hover:bg-transparent hover:text-ink data-[state=on]:border-st-working data-[state=on]:bg-st-working/10 data-[state=on]:text-ink"
          >
            {f.label} <span className="mono text-xs">{data.counts[f.key]}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      {data.rows.length === 0 ? (
        <State kind="empty" text="No PRs match this filter." />
      ) : (
        <div className="overflow-hidden rounded-lg border border-line bg-panel">
          <div aria-hidden className="hidden grid-cols-[8rem_minmax(0,1.2fr)_3rem_6rem_7.5rem_minmax(0,1fr)_4.5rem] gap-x-4 border-b border-line px-4 py-2 text-xs text-dim md:grid">
            <span>Status</span>
            <span>Pull request</span>
            <span>Risk</span>
            <span>CI</span>
            <span>Gate</span>
            <span>Why it waits</span>
            <span className="text-right">Age</span>
          </div>
          <ul aria-label="Pull requests">
            {data.rows.map((r) => (
              <Row key={r.decision.prNumber} r={r} project={data.project} now={now} />
            ))}
          </ul>
        </div>
      )}
      {anyStale && <p className="text-xs text-dim">* Checks unavailable, showing the last known result.</p>}

      <section aria-labelledby="grad-h" className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-4">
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
