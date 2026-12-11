'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { PrListView, ProjectHealthView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { ago } from '../../lib/format';
import { headline, outcomeText, plural, VERDICT_LABELS, verdictSignal } from '../../lib/words';
import { Graduation } from '../Graduation';
import { useSession } from '../LiveProvider';
import { SignalBadge } from '../SignalBadge';
import { State } from '../State';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useQueryParam } from '../useQuery';
import { useRoute } from '../useRoute';

const FILTERS: [string, string][] = [
  ['open', 'Open'],
  ['needs_human', 'Needs review'],
  ['would_auto_merge', 'Would auto-merge'],
  ['blocked', 'CI failing'],
  ['pending', 'Waiting on CI'],
  ['all', 'All'],
];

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
        <span key={p.text} className={p.bad ? 'text-coral' : 'text-dim'}>
          {p.text}
        </span>
      ))}
    </p>
  );
}

export function PrList() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const [filter, setFilter] = useQueryParam('filter', 'open');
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

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold">Pull requests</h1>
          <HealthLine health={data.health} now={now} />
        </div>
        <div className="flex flex-col items-end gap-1">
          <button type="button" onClick={pollNow} disabled={data.health.inFlight > 0} className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise disabled:opacity-50">
            {data.health.inFlight ? 'Checking…' : 'Check now'}
          </button>
          {note && <span className={`text-xs ${note.ok ? 'text-dim' : 'text-coral'}`}>{note.text}</span>}
        </div>
      </div>

      <nav aria-label="Filter by verdict" className="flex flex-wrap gap-1">
        {FILTERS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={data.filter === k}
            onClick={() => setFilter(k)}
            className={`rounded-full border px-3 py-1 text-sm ${data.filter === k ? 'border-teal bg-teal/10 text-ink' : 'border-line text-dim hover:text-ink'}`}
          >
            {label}
            {k !== 'open' && k !== 'all' && data.report.byVerdict[k] ? <span className="ml-1.5 font-mono text-xs">{data.report.byVerdict[k]}</span> : null}
          </button>
        ))}
      </nav>

      {data.rows.length === 0 ? (
        <State kind="empty" text="No PRs match this filter." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-panel text-left text-xs text-dim">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Pull request</th>
                <th scope="col" className="px-3 py-2 font-medium">Verdict</th>
                <th scope="col" className="px-3 py-2 font-medium">Tier</th>
                <th scope="col" className="px-3 py-2 font-medium">Reason</th>
                <th scope="col" className="px-3 py-2 font-medium">Outcome</th>
                <th scope="col" className="px-3 py-2 font-medium">Checked</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map(({ decision: d, outcome }) => (
                <tr key={d.prNumber} className="border-t border-line align-top hover:bg-raise/50">
                  <td className="px-3 py-2">
                    <Link href={`/p/${enc}/prs/${d.prNumber}`} className="hover:underline">
                      <span className="font-mono text-dim">#{d.prNumber}</span> <span className="font-medium">{d.title}</span>
                    </Link>
                    <span className="block text-xs text-dim">{d.author}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <SignalBadge signal={verdictSignal(d.verdict)} label={VERDICT_LABELS[d.verdict as keyof typeof VERDICT_LABELS] ?? d.verdict} />
                  </td>
                  <td className="px-3 py-2 capitalize text-dim">{d.finalTier}</td>
                  <td className="px-3 py-2 text-xs">{headline(d)}</td>
                  <td className="px-3 py-2 text-xs text-dim">{outcomeText(outcome)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-dim">
                    <span className="font-mono" title={`Commit ${d.headSha}`}>
                      {d.headSha.slice(0, 7)}
                    </span>{' '}
                    {ago(d.createdAt, now)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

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
