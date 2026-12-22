'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { setCrumbTitle } from '../shellEvents';
import type { PrDetail, Signal } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { ago } from '../../lib/format';
import type { Tone } from '../../lib/projects';
import { approveBlocked } from '../../lib/approve';
import { gateChain } from '../../lib/gateChain';
import { RISK_LABEL } from '../../lib/reasons';
import { outcomeText, prUrl, safeHttp, VERDICT_LABELS, verdictSignal } from '../../lib/words';
import { useLive, useSession } from '../LiveProvider';
import { State } from '../State';
import { StatusLight } from '../StatusLight';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';
import { WatchBlock } from '../WatchBlock';
import { ApproveMergeDialog } from '../pr/ApproveMergeDialog';
import { FileList } from '../pr/FileList';
import { GateFlow } from '../pr/GateFlow';
import { MergeBox } from '../pr/MergeBox';
import { BranchCard } from '../pr/BranchCard';
import { PrWhy } from '../pr/PrWhy';
import { flaggedFiles, prStatus, reasonRows, summary, needsPerson } from '../../lib/prStatus';

const H2 = 'text-sm font-semibold';
const CARD = 'flex flex-col gap-2 rounded-xl border border-line bg-panel p-5';
const PILL: Record<Tone, string> = { needs: 'bg-amber/15 text-st-needs', stuck: 'bg-st-stuck/10 text-st-stuck', done: 'bg-st-done/10 text-st-done', working: 'bg-st-working/10 text-st-working', idle: 'bg-raise text-dim' };
const RISK_PILL: Record<string, string> = { high: 'bg-st-stuck/10 text-st-stuck', medium: 'bg-amber/15 text-st-needs', low: 'bg-st-done/10 text-st-done' };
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
  const { data, error, reload } = useApi<PrDetail>(project && pr ? `/api/projects/${enc}/prs/${pr}` : null, { project: project ?? undefined, pr: pr ?? undefined, jobs: true });
  const [noteFor, setNoteFor] = useState<{ key: string; ok: boolean; text: string } | null>(null);
  const note = noteFor && noteFor.key === `${project}#${pr}` ? noteFor : null; // a note never follows you to another PR
  const [confirming, setConfirming] = useState(false);
  const prTitle = data?.history[0]?.title;
  useEffect(() => {
    if (prTitle && project && pr) setCrumbTitle(`pr:${project}#${pr}`, prTitle);
  }, [prTitle, project, pr]);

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
  // Approve here when the project allows it and this PR is ready; otherwise point to GitHub.
  const prBlocked = approveBlocked({ open, verdict: d.verdict, ci: data.ci });
  const canMerge = Boolean(session?.can.merge) && !data.mergeBlocked && !data.approvedBy;
  const input = {
    verdict: d.verdict,
    tier: d.finalTier,
    ruleTier: d.deterministicTier,
    tripwires: d.tripwires,
    reasons: data.reasons,
    state: data.outcome?.state ?? null,
    ci: data.ci,
    approvedBy: data.approvedBy,
    files: data.files,
    failing: data.failing,
    refused: data.refused,
    mergesAlone: data.mergesAlone,
    approveHere: canMerge,
  };
  const status = prStatus(input);
  const mergeable = open && (d.verdict === 'needs_human' || d.verdict === 'would_auto_merge');
  const primary =
    canMerge && mergeable ? (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        disabled={prBlocked !== null}
        className="h-9 w-full rounded-md bg-amber text-sm font-semibold text-on-accent hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Approve and merge
      </button>
    ) : gh && open && needsPerson(input) && !data.approvedBy ? (
      <a href={`${gh}/files`} target="_blank" rel="noreferrer" className="flex h-9 w-full items-center justify-center rounded-md bg-amber text-sm font-semibold text-on-accent hover:opacity-90">
        Review on GitHub
      </a>
    ) : null;
  const hint =
    canMerge && mergeable && prBlocked
      ? prBlocked === 'CI is failing.'
        ? 'Turns on once CI passes'
        : prBlocked
      : primary && data.mergeBlocked
        ? `Merging from here is off: ${data.mergeBlocked.replace(/\.$/, '').replace(/^./, (c) => c.toLowerCase())}`
        : null;
  const riskTone = d.finalTier === 'high' ? 'text-st-stuck' : d.finalTier === 'medium' ? 'text-st-needs' : 'text-st-done';

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${PILL[status.tone]}`}>{status.title}</span>
            <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${RISK_PILL[d.finalTier] ?? ''}`}>{risk} risk</span>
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
        </div>
      </header>
      {note && <p className={`-mt-3 text-xs ${note.ok ? 'text-dim' : 'text-st-stuck'}`}>{note.text}</p>}
      <ApproveMergeDialog
        project={data.project}
        items={[{ pr, title: d.title, headSha: d.headSha, risk: risk.toLowerCase(), ...(data.branch.name && !data.branch.fromFork ? { branch: `Branch ${data.branch.name} will be ${data.branch.willDelete ? 'deleted' : 'kept'} after merge.` } : {}) }]}
        open={confirming}
        onOpenChange={setConfirming}
      />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start">
        <aside className="flex min-w-0 flex-col gap-5 lg:sticky lg:top-20 lg:order-2">
          <MergeBox
            s={status}
            gh={gh}
            primary={primary}
            hint={hint}
            footer={
              <>
                <span>
                  On GitHub: <span className="text-ink">{outcomeText(data.outcome, true)}</span>
                </span>
                <span>{posted}</span>
                {mode === 'enforce' && open && needsPerson(input) && !data.approvedBy && (
                  <span className="mt-1 text-ink">
                    On GitHub the <code className="code">masna/gate</code> check spins until you approve here. It is waiting for you, not stuck.
                  </span>
                )}
              </>
            }
          />
          <BranchCard project={data.project} pr={pr} open={open} b={data.branch} gh={gh} onDone={() => void reload()} />
        </aside>
        <div className="flex min-w-0 flex-col gap-5 lg:order-1">
          <PrWhy sentence={summary(input)} rows={reasonRows(input)} concerns={d.llm?.concerns ?? []} policy={d.policySource} riskTone={riskTone} />
          <GateFlow
            steps={chain}
            meta={
              <>
                commit <span className="code">{d.headSha.slice(0, 8)}</span> · policy <span className="code">{d.policyHash.slice(0, 8)}</span> · {ago(d.createdAt, now)}
              </>
            }
          />
          <FileList files={data.files} flagged={flaggedFiles(input)} gh={gh} />
          {data.watch && (
            <section aria-labelledby="after-h" className={CARD}>
              <h2 id="after-h" className={H2}>
                After the merge
              </h2>
              <WatchBlock watch={data.watch} repo={data.repo} />
            </section>
          )}
          {data.history.length > 1 && (
            <details className="rounded-xl border border-line bg-panel px-5 py-3 text-sm">
              <summary className="cursor-pointer font-semibold">
                Earlier decisions <span className="mono text-dim">{data.history.length - 1}</span>
                <span className="ml-2 text-xs font-normal text-dim">A new decision is recorded when the commit or the policy changes.</span>
              </summary>
              <div className="mt-2 overflow-x-auto">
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
            </details>
          )}
        </div>
      </div>
    </div>
  );
}
