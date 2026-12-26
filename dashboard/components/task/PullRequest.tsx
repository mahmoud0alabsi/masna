'use client';

// The task's pull request as a thing of its own: what has to be true before it merges, what
// happens to its branch, what happened after the merge, and the way to the gate's earlier
// decisions on it. None of it is evidence about the change, so it is not on the Proof tab: it
// opens from the action bar's status line while the pull request waits, and it is the last group
// of the Timeline once nothing is asked of the person.

import { Skeleton } from '../Skeleton';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { PrDetail, TaskDetail } from '@api/types.ts';
import { prInput, prStatus } from '../../lib/prStatus';
import { prPageHref } from '../../lib/route';
import { outcomeText, prUrl, safeHttp } from '../../lib/words';
import { useSession } from '../LiveProvider';
import { BranchCard } from '../pr/BranchCard';
import { MergeChecks } from '../pr/MergeBox';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { WatchBlock } from '../WatchBlock';

const H = 'text-[13px] font-[550]';

interface Props {
  d: TaskDetail;
  /** The task's pull request in full, once it is read. */
  pr: PrDetail | null;
  prError: string | null;
  /** After the branch setting changed: read the pull request again. */
  onPrChanged: () => void;
}

/** What the pull request waits for, in a line: the same words its own page leads with. */
function usePrLine(pr: PrDetail | null): { line: string | null; status: ReturnType<typeof prStatus> | null } {
  const { session } = useSession();
  const dec = pr?.history[0];
  const status = pr && dec ? prStatus(prInput(pr, Boolean(session?.can.merge) && !pr.mergeBlocked && !pr.approvedBy)) : null;
  const said = status ? status.lead || status.title : null;
  const open = !pr?.outcome || pr.outcome.state === 'open';
  // "2 of 3 left" says nothing alone: while it is open, say what the count is of.
  return { status, line: said && open ? `Before it merges: ${said.charAt(0).toLowerCase()}${said.slice(1)}` : said };
}

function Facts({ d, pr, prError, onPrChanged, stacked = false }: Props & { /** One column, for a narrow place. */ stacked?: boolean }) {
  const { status } = usePrLine(pr);
  const tp = d.pr;
  if (!tp) return null;
  if (!pr) return prError ? <p className="text-[13px] text-dim">The pull request’s details could not be read: {prError}</p> : <Skeleton layout="lines" rows={3} label="Reading the pull request" />;
  const dec = pr.history[0];
  const gh = safeHttp(dec?.url) ?? prUrl(pr.repo, tp.number);
  const open = tp.state === 'open' && (!pr.outcome || pr.outcome.state === 'open');
  return (
    <div className="flex flex-col gap-3">
      {status && status.checks.length > 0 ? (
        <section aria-label={open ? 'Before it merges' : 'What it took to merge'}>
          <MergeChecks checks={status.checks} gh={gh} />
        </section>
      ) : (
        <p className="border-t border-line py-[11px] text-[13px] text-dim">On GitHub: {outcomeText(pr.outcome, true)}</p>
      )}
      <div className={`grid gap-3 [&>*]:min-w-0 ${stacked ? '' : 'md:grid-cols-2'}`}>
        <BranchCard project={pr.project} pr={tp.number} open={open} b={pr.branch} gh={gh} onDone={onPrChanged} />
        {pr.watch && (
          <section aria-labelledby="after-h" className="flex flex-col gap-2 rounded-xl bg-sunk p-4 ring-1 ring-line ring-inset">
            <h3 id="after-h" className={H}>
              After the merge
            </h3>
            <WatchBlock watch={pr.watch} repo={pr.repo} />
          </section>
        )}
      </div>
      {pr.history.length > 1 && (
        <p className="text-xs text-dim">
          The gate decided {pr.history.length} times on this pull request.{' '}
          <Link href={prPageHref(pr.project, tp.number)} className="text-masna underline-offset-2 hover:underline">
            See the earlier decisions
          </Link>
        </p>
      )}
    </div>
  );
}

/** The panel the action bar's status line opens. */
export function PullRequestDialog({ open, onOpenChange, ...p }: Props & { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { line } = usePrLine(p.pr);
  if (!p.d.pr) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogTitle>Pull request #{p.d.pr.number}</DialogTitle>
        <DialogDescription>{line ?? 'What has to be true before it merges, and what happens to its branch.'}</DialogDescription>
        <Facts {...p} stacked />
      </DialogContent>
    </Dialog>
  );
}

/** The same, folded, as the last group of the Timeline: for a task that asks nothing of the person. */
export function PullRequestGroup(p: Props) {
  const { line } = usePrLine(p.pr);
  if (!p.d.pr) return null;
  return (
    <details id="pull-request" className="group scroll-mt-24 border-t border-line pt-3">
      <summary className={`flex cursor-pointer list-none items-center gap-1.5 ${H} [&::-webkit-details-marker]:hidden`}>
        <ChevronRight aria-hidden className="size-3.5 shrink-0 text-dim transition-transform group-open:rotate-90" />
        Pull request #{p.d.pr.number}
        {line && <span className="ml-auto min-w-0 truncate pl-3 text-xs font-normal text-dim">{line}</span>}
      </summary>
      <div className="pt-3">
        <Facts {...p} />
      </div>
    </details>
  );
}
