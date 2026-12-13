'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { PrDetail, Task } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { ago } from '../../lib/format';
import { orderedReasons, outcomeText, prUrl, safeHttp, VERDICT_LABELS, verdictSignal } from '../../lib/words';
import { useLive, useSession } from '../LiveProvider';
import { SignalBadge } from '../SignalBadge';
import { State } from '../State';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';
import { WatchBlock } from '../WatchBlock';

const H2 = 'text-sm font-semibold';
const CARD = 'flex flex-col gap-2 rounded-lg border border-line bg-panel p-4';

export function PrPage() {
  const route = useRoute();
  const project = route?.kind === 'pr' ? route.project : null;
  const pr = route?.kind === 'pr' ? route.pr : null;
  const enc = project ? encodeURIComponent(project) : '';
  const { session } = useSession();
  const { projects } = useLive();
  const now = useNow(30_000);
  const { data, error } = useApi<PrDetail>(project && pr ? `/api/projects/${enc}/prs/${pr}` : null, { project: project ?? undefined, pr: pr ?? undefined, jobs: true });
  const tasks = useApi<Task[]>(project ? `/api/projects/${enc}/tasks` : null, { project: project ?? undefined });
  const [noteFor, setNoteFor] = useState<{ key: string; ok: boolean; text: string } | null>(null);
  const note = noteFor && noteFor.key === `${project}#${pr}` ? noteFor : null; // a note never follows you to another PR

  if (!route) return <State kind="loading" />;
  if (error && !data) {
    return /not found|no such/i.test(error) ? (
      <State kind="empty" text={`No such PR in ${project}.`}>
        <Link href={`/p/${enc}/prs`} className="mt-2 block text-teal underline underline-offset-2">
          Back to pull requests
        </Link>
      </State>
    ) : (
      <State kind="error" text={error} />
    );
  }
  if (!data || !pr) return <State kind="loading" text="Loading the PR…" />;

  const d = data.history[0];
  const mode = projects?.find((p) => p.id === data.project)?.mode;
  const gh = safeHttp(d.url) ?? prUrl(data.repo, pr);
  const task = tasks.data?.find((t) => t.prNumber === pr);
  const recheck = async () => {
    if (!session) return;
    const r = await postAction(`/api/projects/${enc}/prs/${pr}/recheck`, {}, session.csrf);
    setNoteFor({ key: `${project}#${pr}`, ok: r.ok, text: r.ok ? 'Re-check queued.' : (r.error ?? 'The factory refused.') });
  };
  const posted =
    mode !== 'advisory'
      ? `${mode === 'enforce' ? 'Enforce' : 'Observe'} mode: the verdict is not posted as a comment.`
      : data.report
        ? `Posted as a ${data.report.channel === 'comment' ? 'comment' : 'check run'} for commit ${data.report.headSha.slice(0, 8)}, ${ago(data.report.postedAt, now)}.`
        : 'Not posted yet.';

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <nav aria-label="Breadcrumb" className="text-xs text-dim">
        <Link href={`/p/${enc}/prs`} className="hover:text-ink">
          Pull requests
        </Link>{' '}
        / #{pr}
      </nav>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">
            <span className="font-mono text-dim">#{pr}</span> {d.title}
          </h1>
          <p className="text-sm text-dim">
            by {d.author}
            {task && (
              <>
                {' · '}
                <Link href={`/p/${enc}/tasks/${task.id}`} className="text-teal underline underline-offset-2">
                  from task #{task.id}
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {session?.can.recheck && (
            <button type="button" onClick={recheck} disabled={data.inFlight} className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise disabled:opacity-50">
              {data.inFlight ? 'Checking…' : 'Re-check'}
            </button>
          )}
          {gh && (
            <a href={gh} target="_blank" rel="noreferrer" className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise">
              Open on GitHub
            </a>
          )}
        </div>
      </div>
      {note && <p className={`-mt-3 text-xs ${note.ok ? 'text-dim' : 'text-coral'}`}>{note.text}</p>}

      <section aria-labelledby="dec-h" className={CARD}>
        <h2 id="dec-h" className="flex flex-wrap items-center gap-3">
          <SignalBadge signal={verdictSignal(d.verdict)} label={VERDICT_LABELS[d.verdict as keyof typeof VERDICT_LABELS] ?? d.verdict} />
          <span className="text-sm capitalize">{d.finalTier} risk</span>
          {d.llm && (
            <span className="text-xs text-dim">
              (rules said {d.deterministicTier}, AI said {d.llm.tier})
            </span>
          )}
        </h2>
        <ul className="flex flex-col gap-1 text-sm">
          {orderedReasons(d).map((r, i) => (
            <li key={i} className={r.kind === 'start' ? 'text-dim' : ''}>
              {r.kind === 'tripwire' ? (
                <>
                  <strong className="text-coral">{r.label}</strong>
                  {r.text}
                </>
              ) : (
                r.text
              )}
            </li>
          ))}
        </ul>
        {d.tripwires.length > 0 && <p className="text-xs text-dim">Tripwires: {d.tripwires.join(', ')}</p>}
        <p className="text-xs text-dim">
          Commit <span className="font-mono">{d.headSha.slice(0, 8)}</span> · policy <span className="font-mono">{d.policyHash.slice(0, 8)}</span> · decided {ago(d.createdAt, now)} under{' '}
          <code className="font-mono">{d.policySource}</code>
        </p>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section aria-labelledby="out-h" className={CARD}>
          <h2 id="out-h" className={H2}>
            What happened
          </h2>
          <p className="text-sm">{outcomeText(data.outcome, true)}</p>
          <p className="text-xs text-dim">{posted}</p>
        </section>
        <section aria-labelledby="ai-h" className={CARD}>
          <h2 id="ai-h" className={H2}>
            AI classifier
          </h2>
          {d.llm ? (
            <>
              <p className="text-sm">
                <span className="capitalize">{d.llm.tier}</span> · {d.llm.summary}
              </p>
              {d.llm.error && <p className="text-xs text-coral">{d.llm.error}</p>}
              {d.llm.concerns.length > 0 && (
                <ul className="list-disc pl-4 text-xs">
                  {d.llm.concerns.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-dim">{d.llm.model ?? ''} It can raise the tier, never lower it.</p>
            </>
          ) : (
            <p className="text-sm text-dim">
              {d.tripwires.length
                ? 'Skipped: a tripwire already sent this PR to review.'
                : d.deterministicTier === 'high'
                  ? 'Skipped: the rules already rated this high risk.'
                  : 'Not run: the policy has it off, or no team API key is set.'}
            </p>
          )}
        </section>
      </div>

      {data.watch && (
        <section aria-labelledby="after-h" className={CARD}>
          <h2 id="after-h" className={H2}>
            After the merge
          </h2>
          <WatchBlock watch={data.watch} repo={data.repo} />
        </section>
      )}

      <section aria-labelledby="files-h" className={CARD}>
        <h2 id="files-h" className={H2}>
          Changed files <span className="font-mono text-dim">{data.files.length}</span>
        </h2>
        {data.files.length === 0 ? (
          <p className="text-sm text-dim">No file list was recorded for this decision.</p>
        ) : (
          <ul className="flex flex-col font-mono text-xs">
            {data.files.map((f) => (
              <li key={f.path} className="flex gap-3 border-t border-line py-1 first:border-t-0">
                <span className="min-w-0 flex-1 break-all">
                  {f.previousPath ? `${f.previousPath} → ` : ''}
                  {f.path}
                </span>
                <span className="text-dim">{f.status}</span>
                <span className="text-green">+{f.additions}</span>
                <span className="text-coral">−{f.deletions}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="hist-h" className={CARD}>
        <h2 id="hist-h" className={H2}>
          Decisions for this PR
        </h2>
        <p className="text-xs text-dim">A new decision is recorded when the commit or the policy changes.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="text-left text-xs text-dim">
              <tr>
                <th scope="col" className="py-1 font-medium">Commit / policy</th>
                <th scope="col" className="py-1 font-medium">Verdict</th>
                <th scope="col" className="py-1 font-medium">Tier</th>
                <th scope="col" className="py-1 font-medium">Decided</th>
              </tr>
            </thead>
            <tbody>
              {data.history.map((h) => (
                <tr key={h.id} className="border-t border-line">
                  <td className="py-1.5 font-mono text-xs">
                    {h.headSha.slice(0, 8)} / {h.policyHash.slice(0, 8)}
                  </td>
                  <td className="py-1.5">
                    <SignalBadge signal={verdictSignal(h.verdict)} label={VERDICT_LABELS[h.verdict as keyof typeof VERDICT_LABELS] ?? h.verdict} />
                  </td>
                  <td className="py-1.5 capitalize text-dim">{h.finalTier}</td>
                  <td className="py-1.5 text-xs text-dim">{ago(h.createdAt, now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
