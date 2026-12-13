'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { PrDetail, Signal } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { ago } from '../../lib/format';
import type { Tone } from '../../lib/projects';
import { reasonText, RISK_LABEL } from '../../lib/reasons';
import { outcomeText, prUrl, safeHttp, VERDICT_LABELS, verdictSignal } from '../../lib/words';
import { useLive, useSession } from '../LiveProvider';
import { State } from '../State';
import { StatusLight } from '../StatusLight';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';
import { WatchBlock } from '../WatchBlock';

const H2 = 'text-sm font-semibold';
const CARD = 'flex flex-col gap-2 rounded-lg border border-line bg-panel p-4';
const TONE: Record<Signal, Tone> = { running: 'working', needs_person: 'needs', broke_main: 'stuck', done: 'done', idle: 'idle' };
const verdictLight = (v: string) => ({ tone: TONE[verdictSignal(v)], label: VERDICT_LABELS[v as keyof typeof VERDICT_LABELS] ?? v });

export function PrPage() {
  const route = useRoute();
  const project = route?.kind === 'pr' ? route.project : null;
  const pr = route?.kind === 'pr' ? route.pr : null;
  const enc = project ? encodeURIComponent(project) : '';
  const { session } = useSession();
  const { projects } = useLive();
  const now = useNow(30_000);
  const { data, error } = useApi<PrDetail>(project && pr ? `/api/projects/${enc}/prs/${pr}` : null, { project: project ?? undefined, pr: pr ?? undefined, jobs: true });
  const [noteFor, setNoteFor] = useState<{ key: string; ok: boolean; text: string } | null>(null);
  const note = noteFor && noteFor.key === `${project}#${pr}` ? noteFor : null; // a note never follows you to another PR

  if (!route) return <State kind="loading" />;
  if (error && !data) {
    return /not found|no such/i.test(error) ? (
      <State kind="empty" text={`No such PR in ${project}.`}>
        <Link href={`/p/${enc}/prs`} className="mt-2 block text-st-working underline underline-offset-2">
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
  const light = verdictLight(d.verdict);
  const risk = RISK_LABEL[d.finalTier as keyof typeof RISK_LABEL] ?? d.finalTier;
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
            <span className="mono text-dim">#{pr}</span> {d.title}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <StatusLight tone={light.tone} label={light.label} />
            <span className="text-dim">{risk} risk</span>
            {data.outcome && data.outcome.state !== 'open' && <span className="text-dim">{data.outcome.state === 'merged' ? 'Merged' : 'Closed'}</span>}
          </p>
          <p className="text-sm text-dim">
            by {d.author}
            {data.taskId !== null && (
              <>
                {' · '}
                <Link href={`/p/${enc}/tasks/${data.taskId}`} className="mono underline underline-offset-2 hover:text-ink">
                  from task #{data.taskId}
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
      {note && <p className={`-mt-3 text-xs ${note.ok ? 'text-dim' : 'text-st-stuck'}`}>{note.text}</p>}

      <section aria-labelledby="dec-h" className={CARD}>
        <h2 id="dec-h" className="flex flex-wrap items-center gap-3">
          <span className={H2}>Why the gate decided this</span>
          {d.llm && (
            <span className="text-xs text-dim">
              (rules said {d.deterministicTier}, AI said {d.llm.tier})
            </span>
          )}
        </h2>
        {data.reasons.length === 0 ? (
          <p className="text-sm text-dim">— No reasons were recorded for this decision.</p>
        ) : (
          <ul className="flex flex-col gap-1.5 text-sm">
            {data.reasons.map((r, i) => (
              <li key={i} className={`flex flex-wrap items-baseline gap-x-2 ${r.id === 'start' ? 'text-dim' : ''}`}>
                <span>{reasonText(r)}</span>
                {r.detail && r.id !== 'size' && r.id !== 'author' && r.id !== 'ai-concern' && !(r.id === 'start' && r.detail === 'default') && <span className="mono break-all text-xs text-dim">{r.detail}</span>}
              </li>
            ))}
          </ul>
        )}
        <details className="text-xs text-dim">
          <summary className="cursor-pointer hover:text-ink">Recorded reasons</summary>
          <ul className="mono mt-1 flex flex-col gap-0.5 break-all">
            {d.reasons.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
            {d.tripwires.map((x) => (
              <li key={x}>tripwire {x}</li>
            ))}
          </ul>
        </details>
        <p className="text-xs text-dim">
          Commit <span className="mono">{d.headSha.slice(0, 8)}</span> · policy <span className="mono">{d.policyHash.slice(0, 8)}</span> · decided {ago(d.createdAt, now)} under{' '}
          <code className="mono">{d.policySource}</code>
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
              {d.llm.error && <p className="text-xs text-st-stuck">{d.llm.error}</p>}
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
          Changed files <span className="mono text-dim">{data.files.length}</span>
        </h2>
        {data.files.length === 0 ? (
          <p className="text-sm text-dim">No file list was recorded for this decision.</p>
        ) : (
          <ul className="mono flex flex-col text-xs">
            {data.files.map((f) => (
              <li key={f.path} className="flex gap-3 border-t border-line py-1 first:border-t-0">
                <span className="min-w-0 flex-1 break-all">
                  {f.previousPath ? `${f.previousPath} → ` : ''}
                  {f.path}
                </span>
                <span className="text-dim">{f.status}</span>
                <span className="text-st-done">+{f.additions}</span>
                <span className="text-st-stuck">−{f.deletions}</span>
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
                  <td className="mono py-1.5 text-xs">
                    {h.headSha.slice(0, 8)} / {h.policyHash.slice(0, 8)}
                  </td>
                  <td className="py-1.5">
                    <StatusLight {...verdictLight(h.verdict)} />
                  </td>
                  <td className="py-1.5 capitalize text-dim">{h.finalTier}</td>
                  <td className="mono py-1.5 text-xs text-dim">{ago(h.createdAt, now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
