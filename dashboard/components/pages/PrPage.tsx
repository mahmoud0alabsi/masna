'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { setCrumbTitle } from '../shellEvents';
import type { DiffView, PrDetail, Signal } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { riskChip, toneChip } from '../../lib/chip';
import { Chip } from '../Chip';
import { ago } from '../../lib/format';
import type { Tone } from '../../lib/projects';
import { mergeOffer } from '../../lib/approve';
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
import { ChangesView } from '../diff/ChangesView';
import { useQueryParam } from '../useQuery';
import { GateFlow } from '../pr/GateFlow';
import { MergeBox } from '../pr/MergeBox';
import { BranchCard } from '../pr/BranchCard';
import { PrWhy } from '../pr/PrWhy';
import { flaggedFiles, prInput, prStatus, reasonRows, summary, needsPerson } from '../../lib/prStatus';
import { ArrowUpRight } from 'lucide-react';
import { Button } from '../ui/button';
import { WhyBox } from '../task/WhyBox';
import { policyWords } from '../../lib/taskHead';
import { prMovedTo } from '../../lib/route';

const H2 = 'text-[13px] font-[550]';
/** The pull request page has no task's findings to put under lines. */
const NO_FINDINGS: never[] = [];
const CARD = 'flex flex-col gap-2 rounded-xl bg-sunk p-4 ring-1 ring-line ring-inset';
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
  // The diff inside the page. Until it is read (or when it cannot be), the plain list of files stands in.
  const diffApi = useApi<DiffView>(project && pr ? `/api/projects/${enc}/prs/${pr}/diff` : null, { project: project ?? undefined, pr: pr ?? undefined });
  const [fileParam, setFile] = useQueryParam('file', '');
  const [noteFor, setNoteFor] = useState<{ key: string; ok: boolean; text: string } | null>(null);
  const note = noteFor && noteFor.key === `${project}#${pr}` ? noteFor : null; // a note never follows you to another PR
  const [confirming, setConfirming] = useState(false);
  const prTitle = data?.history[0]?.title;
  // A pull request a task opened is read on the task's page, which shows all of it.
  const router = useRouter();
  // Data only arrives in the browser, so the address can be read while rendering.
  const movedTo = data && project ? prMovedTo(project, data.taskNum, location.search, location.hash) : null;
  useEffect(() => {
    if (movedTo) router.replace(movedTo);
  }, [movedTo, router]);
  useEffect(() => {
    if (prTitle && project && pr) setCrumbTitle(`pr:${project}#${pr}`, prTitle);
  }, [prTitle, project, pr]);

  if (!route) return <State kind="loading" layout="task" />;
  if (error && !data) {
    return /not found|no such/i.test(error) ? (
      <State kind="empty" text={`No such PR in ${project}.`}>
        <Link href={`/p/${enc}/prs`} className="mt-2 block text-masna underline underline-offset-2">
          Back to pull requests
        </Link>
      </State>
    ) : (
      <State kind="error" text={error} />
    );
  }
  if (!data || !pr || movedTo) return <State kind="loading" text="Loading the PR…" layout="task" />;

  const d = data.history[0];
  const mode = projects?.find((p) => p.id === data.project)?.mode;
  const gh = safeHttp(d.url) ?? prUrl(data.repo, pr);
  const risk = RISK_LABEL[d.finalTier as keyof typeof RISK_LABEL] ?? d.finalTier;
  const recheck = async () => {
    if (!session) return;
    const r = await postAction(`/api/projects/${enc}/prs/${pr}/recheck`, {}, session.csrf);
    setNoteFor({ key: `${project}#${pr}`, ok: r.ok, text: r.ok ? 'Re-check queued.' : (r.error ?? 'Masna refused.') });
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
  const input = prInput(data, Boolean(session?.can.merge) && !data.mergeBlocked && !data.approvedBy);
  const status = prStatus(input);
  const offer = mergeOffer({ open, verdict: d.verdict, ci: data.ci, ciUnlisted: data.ciUnlisted, mayMerge: Boolean(session?.can.merge), mergeBlocked: data.mergeBlocked, approvedBy: data.approvedBy, needsPerson: needsPerson(input), onGitHub: Boolean(gh) });
  const primary =
    offer?.kind === 'here' ? (
      <Button type="button" size="lg" onClick={() => setConfirming(true)} disabled={offer.blocked !== null} className="w-full">
        Approve and merge
      </Button>
    ) : offer?.kind === 'github' && gh ? (
      <Button asChild size="lg" className="w-full">
        <a href={`${gh}/files`} target="_blank" rel="noreferrer">
          Review on GitHub
          <ArrowUpRight aria-hidden className="size-3.5" />
        </a>
      </Button>
    ) : null;
  const hint = offer?.hint ?? null;
  // The same box the task page opens with, while this PR waits for a person.
  const waits = open && needsPerson(input) && !data.approvedBy;
  const policy = policyWords(d.policySource);
  const riskTone = d.finalTier === 'high' ? 'text-bad' : d.finalTier === 'medium' ? 'text-you' : 'text-ok';

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2.5">
          <h1 className="max-w-[34ch] font-display text-[23px] leading-[1.14] font-medium tracking-[-0.035em] text-balance sm:text-[27px]">
            <span className="text-faint">#{pr}</span> {d.title}
          </h1>
          <p className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[12.5px] text-dim">
            <Chip tone={toneChip(status.tone)}>{status.title}</Chip>
            <Chip tone={riskChip(d.finalTier)}>{risk} risk</Chip>
            <span>opened by {d.author}</span>
            {data.taskId !== null && (
              <Link href={`/p/${enc}/tasks/${data.taskNum}`} className="underline-offset-2 hover:text-ink hover:underline">
                Task #{data.taskNum}
              </Link>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {session?.can.recheck && (
            <Button type="button" variant="outline" onClick={recheck} disabled={data.inFlight}>
              {data.inFlight ? 'Checking…' : 'Check again'}
            </Button>
          )}
          {gh && (
            <Button asChild variant="outline">
              <a href={gh} target="_blank" rel="noreferrer">
                Open on GitHub
                <ArrowUpRight aria-hidden className="size-3.5" />
              </a>
            </Button>
          )}
        </div>
      </header>
      {note && <p className={`-mt-3 text-xs ${note.ok ? 'text-dim' : 'text-bad'}`}>{note.text}</p>}
      <ApproveMergeDialog
        project={data.project}
        items={[{ noCi: data.ciUnlisted, pr, title: d.title, headSha: d.headSha, risk: risk.toLowerCase(), ...(data.branch.name && !data.branch.fromFork ? { branch: `Branch ${data.branch.name} will be ${data.branch.willDelete ? 'deleted' : 'kept'} after merge.` } : {}) }]}
        open={confirming}
        onOpenChange={setConfirming}
      />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start">
        <aside className="flex min-w-0 flex-col gap-5 lg:sticky lg:top-0 lg:order-2">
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
                {data.ciUnlisted && open && (
                  <Link href={`/p/${enc}/settings`} className="mt-1 text-you underline underline-offset-2">
                    No CI is listed. Set &quot;CI that must pass&quot; in settings.
                  </Link>
                )}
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
          {waits && (
            <WhyBox
              why={{ tone: 'you', heading: 'Why this one needs you', lead: summary(input), ...(policy ? { fine: `Decided by {file}${policy.branch ? ` on ${policy.branch}` : ''}.`, code: policy.file } : {}) }}
            />
          )}
          <GateFlow
            steps={chain}
            meta={
              <>
                commit <span className="code">{d.headSha.slice(0, 8)}</span> · policy <span className="code">{d.policyHash.slice(0, 8)}</span> · {ago(d.createdAt, now)}
              </>
            }
          />
          <PrWhy sentence={waits ? undefined : summary(input)} rows={reasonRows(input)} concerns={d.llm?.concerns ?? []} policy={d.policySource} riskTone={riskTone} />
          {diffApi.data && diffApi.data.pr === pr && diffApi.data.files.length > 0 ? (
            <section aria-labelledby="files-h" className="flex flex-col gap-2">
              <h2 id="files-h" className={H2}>
                Changed files <span className="mono font-normal text-faint">{diffApi.data.files.length}</span>
              </h2>
              <div className="overflow-hidden rounded-[10px] bg-panel ring-1 ring-line ring-inset">
                <ChangesView diff={diffApi.data} error={null} findings={NO_FINDINGS} selected={fileParam} onSelect={setFile} gh={gh} />
              </div>
            </section>
          ) : (
            <FileList files={data.files} flagged={flaggedFiles(input)} gh={gh} />
          )}
          {data.watch && (
            <section aria-labelledby="after-h" className={CARD}>
              <h2 id="after-h" className={H2}>
                After the merge
              </h2>
              <WatchBlock watch={data.watch} repo={data.repo} />
            </section>
          )}
          {data.history.length > 1 && (
            <details className="rounded-xl bg-sunk px-4 py-3 text-[13px] ring-1 ring-line ring-inset">
              <summary className="cursor-pointer font-[550]">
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
