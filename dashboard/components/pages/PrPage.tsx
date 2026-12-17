'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { PrDetail, Signal } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { ago } from '../../lib/format';
import type { Tone } from '../../lib/projects';
import { approveBlocked } from '../../lib/approve';
import { gateChain, type GateTone } from '../../lib/gateChain';
import { reasonText, RISK_LABEL } from '../../lib/reasons';
import { outcomeText, prUrl, safeHttp, VERDICT_LABELS, verdictSignal } from '../../lib/words';
import { useLive, useSession } from '../LiveProvider';
import { State } from '../State';
import { StatusLight } from '../StatusLight';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';
import { WatchBlock } from '../WatchBlock';
import { ApproveMergeDialog } from '../pr/ApproveMergeDialog';

const H2 = 'text-sm font-semibold';
const CARD = 'flex flex-col gap-2 rounded-xl border border-line bg-panel p-5';
const PILL: Record<Tone, string> = { needs: 'bg-amber/15 text-st-needs', stuck: 'bg-st-stuck/10 text-st-stuck', done: 'bg-st-done/10 text-st-done', working: 'bg-st-working/10 text-st-working', idle: 'bg-raise text-dim' };
const RISK_PILL: Record<string, string> = { high: 'bg-st-stuck/10 text-st-stuck', medium: 'bg-amber/15 text-st-needs', low: 'bg-st-done/10 text-st-done' };
const CHAIN: Record<GateTone, string> = { plain: 'border-line bg-panel', stuck: 'border-st-stuck/60 bg-panel', needs: 'border-amber bg-amber/10', done: 'border-st-done/60 bg-st-done/5', off: 'border-line bg-raise/60' };
const CHAIN_LABEL: Record<GateTone, string> = { plain: 'text-dim', stuck: 'text-st-stuck', needs: 'text-st-needs', done: 'text-st-done', off: 'text-dim' };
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
  const [confirming, setConfirming] = useState(false);

  if (!route) return <State kind="loading" layout="detail" />;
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
  if (!data || !pr) return <State kind="loading" text="Loading the PR…" layout="detail" />;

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

  const chain = gateChain(data);
  const open = !data.outcome || data.outcome.state === 'open';
  const needsYou = open && d.verdict === 'needs_human';
  // Approve here when the project allows it and this PR is ready; otherwise point to GitHub.
  const prBlocked = approveBlocked({ open, verdict: d.verdict, ci: data.ci });
  const canMerge = Boolean(session?.can.merge) && !data.mergeBlocked && !data.approvedBy;
  const mergeWhy = data.mergeBlocked ?? prBlocked;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${PILL[light.tone]}`}>{needsYou ? 'Needs you' : light.label}</span>
            <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${RISK_PILL[d.finalTier] ?? ''}`}>{risk} risk</span>
            {data.outcome && data.outcome.state !== 'open' && <span className="rounded-md bg-raise px-2 py-0.5 text-xs font-semibold">{data.outcome.state === 'merged' ? 'Merged' : 'Closed'}</span>}
            <span className="text-dim">
              opened by {d.author}
              {data.taskId !== null && (
                <>
                  {' · '}
                  <Link href={`/p/${enc}/tasks/${data.taskId}`} className="underline underline-offset-2 hover:text-ink">
                    from task #{data.taskId}
                  </Link>
                </>
              )}
            </span>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">
            {d.title} <span className="text-dim">#{pr}</span>
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {session?.can.recheck && (
            <button type="button" onClick={recheck} disabled={data.inFlight} className="rounded-md border border-line bg-panel px-3 py-1.5 text-sm font-medium hover:bg-raise disabled:opacity-50">
              {data.inFlight ? 'Checking…' : 'Check again'}
            </button>
          )}
          {gh && (
            <a href={gh} target="_blank" rel="noreferrer" className="rounded-md border border-line bg-panel px-3 py-1.5 text-sm font-medium hover:bg-raise">
              Open on GitHub
            </a>
          )}
          {data.approvedBy && open ? (
            <span className="rounded-md bg-st-done/10 px-3 py-1.5 text-sm font-semibold text-st-done">Approved by {data.approvedBy}, merging</span>
          ) : canMerge && open && (d.verdict === 'needs_human' || d.verdict === 'would_auto_merge') ? (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              disabled={prBlocked !== null}
              title={prBlocked ?? undefined}
              className="rounded-md bg-amber px-3 py-1.5 text-sm font-semibold text-on-accent hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Approve and merge
            </button>
          ) : (
            gh &&
            needsYou && (
              <a href={`${gh}/files`} target="_blank" rel="noreferrer" title={mergeWhy ?? undefined} className="rounded-md bg-amber px-3 py-1.5 text-sm font-semibold text-on-accent hover:opacity-90">
                Review on GitHub
              </a>
            )
          )}
        </div>
      </header>
      {note && <p className={`-mt-3 text-xs ${note.ok ? 'text-dim' : 'text-st-stuck'}`}>{note.text}</p>}
      {canMerge && open && prBlocked && needsYou && <p className="-mt-3 text-right text-xs text-dim">{prBlocked} Approve and merge works once CI passes.</p>}
      <ApproveMergeDialog
        project={data.project}
        items={[{ pr, title: d.title, headSha: d.headSha, risk: risk.toLowerCase() }]}
        open={confirming}
        onOpenChange={setConfirming}
      />

      <section aria-labelledby="dec-h" className="flex flex-col rounded-xl border border-line bg-panel">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-5 py-3">
          <h2 id="dec-h" className="font-semibold">
            How the gate decided
          </h2>
          <span className="text-xs text-dim">
            commit <span className="code">{d.headSha.slice(0, 8)}</span> · policy <span className="code">{d.policyHash.slice(0, 8)}</span> · {ago(d.createdAt, now)}
          </span>
        </div>
        <ol className="flex flex-col gap-3 p-5 lg:flex-row lg:items-stretch lg:gap-0">
          {chain.map((c, i) => (
            <li key={c.kind} className={`flex flex-col items-stretch lg:flex-row lg:items-center ${i > 0 ? 'lg:flex-1' : ''}`}>
              {i > 0 && <span aria-hidden className="mx-auto h-3 w-0.5 bg-st-idle lg:mx-0 lg:h-0.5 lg:w-auto lg:min-w-6 lg:flex-1" />}
              <div className={`flex min-w-0 flex-col gap-0.5 rounded-lg border px-4 py-3 lg:w-52 lg:shrink-0 ${CHAIN[c.tone]}`}>
                <span className={`text-xs font-medium ${CHAIN_LABEL[c.tone]}`}>{c.label}</span>
                <span className={`font-semibold ${c.tone === 'off' ? 'text-dim' : 'text-ink'}`}>{c.title}</span>
                <span className={`truncate text-sm text-dim ${c.kind === 'changed' ? 'code text-xs' : ''}`} title={c.sub}>
                  {c.sub}
                </span>
              </div>
            </li>
          ))}
        </ol>
        <details className="border-t border-line px-5 py-3 text-sm">
          <summary className="cursor-pointer text-dim hover:text-ink">Every reason the gate recorded</summary>
          {data.reasons.length === 0 ? (
            <p className="mt-2 text-dim">No reasons were recorded for this decision.</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-1.5">
              {data.reasons.map((r, i) => (
                <li key={i} className={`flex flex-wrap items-baseline gap-x-2 ${r.id === 'start' ? 'text-dim' : ''}`}>
                  <span>{reasonText(r)}</span>
                  {r.detail && r.id !== 'size' && r.id !== 'author' && r.id !== 'ai-concern' && r.id !== 'start' && <span className="code break-all text-xs text-dim">{r.detail}</span>}
                </li>
              ))}
            </ul>
          )}
          {d.llm && d.llm.concerns.length > 0 && (
            <ul className="mt-2 list-disc pl-4 text-xs">
              {d.llm.concerns.map((c) => (
                <li key={c}>AI concern: {c}</li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-dim">
            Decided under <code className="code">{d.policySource}</code>. The AI can raise the risk, never lower it.
          </p>
        </details>
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:items-start">
        <div className="flex min-w-0 flex-col gap-5">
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
          <ul className="code flex flex-col text-xs">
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

        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <section aria-labelledby="out-h" className={CARD}>
            <h2 id="out-h" className={H2}>
              What happened
            </h2>
            <p className="text-sm">{outcomeText(data.outcome, true)}</p>
            <p className="text-xs text-dim">{posted}</p>
          </section>
      <section aria-labelledby="hist-h" className={CARD}>
        <h2 id="hist-h" className={H2}>
          Decisions for this PR
        </h2>
        <p className="text-xs text-dim">A new decision is recorded when the commit or the policy changes.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-dim">
              <tr>
                <th scope="col" className="py-1 font-medium">Commit / policy</th>
                <th scope="col" className="py-1 font-medium">Verdict</th>
                <th scope="col" className="py-1 font-medium">Decided</th>
              </tr>
            </thead>
            <tbody>
              {data.history.map((h) => (
                <tr key={h.id} className="border-t border-line">
                  <td className="code py-1.5 text-xs">
                    {h.headSha.slice(0, 8)} / {h.policyHash.slice(0, 8)}
                  </td>
                  <td className="py-1.5">
                    <StatusLight {...verdictLight(h.verdict)} />
                  </td>
                  <td className="mono py-1.5 text-xs text-dim">{ago(h.createdAt, now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
        </div>
      </div>
    </div>
  );
}
