'use client';

// How the gate decided, folded under the box that says why the task needs the person: the box is
// the short answer, and this is the working behind it. One line with the verdict; opened, the
// gate's steps and every reason it gave. `#gate` in the address opens it.

import { Skeleton } from '../Skeleton';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { PrDetail, TaskDetail } from '@api/types.ts';
import { ago } from '../../lib/format';
import { gateChain } from '../../lib/gateChain';
import { gateVerdict } from '../../lib/proof';
import { prInput, reasonRows } from '../../lib/prStatus';
import { prPageHref } from '../../lib/route';
import { useSession } from '../LiveProvider';
import { GateFlow } from '../pr/GateFlow';
import { PrWhy } from '../pr/PrWhy';

const INK = { ok: 'text-ok', bad: 'text-bad', you: 'text-you', dim: 'text-dim' } as const;

export function GateDecision({ d, pr, prError, now }: {
  d: TaskDetail;
  /** The task's pull request in full, once it is read. */
  pr: PrDetail | null;
  prError: string | null;
  now: number;
}) {
  const { session } = useSession();
  const tp = d.pr;
  const verdict = gateVerdict(d);
  // Nothing to fold away before the gate has judged the pull request.
  if (!tp || !verdict) return null;
  const dec = pr?.history[0];
  const input = pr && dec ? prInput(pr, Boolean(session?.can.merge) && !pr.mergeBlocked && !pr.approvedBy) : null;
  const riskTone = dec?.finalTier === 'high' ? 'text-bad' : dec?.finalTier === 'medium' ? 'text-you' : 'text-ok';
  return (
    <details id="gate" className="group -mt-3 scroll-mt-24 rounded-xl ring-1 ring-line ring-inset">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-xl px-4 py-2.5 text-[13px] font-[550] hover:bg-sunk/60 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-3.5 shrink-0 text-dim transition-transform group-open:rotate-90" />
        <span className="whitespace-nowrap">How the gate decided</span>
        <span className={`ml-auto inline-flex items-center gap-1.5 text-xs font-normal whitespace-nowrap ${INK[verdict.tone]}`}>
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
          {verdict.text}
        </span>
      </summary>
      <div className="flex flex-col gap-4 border-t border-line px-4 pt-3.5 pb-4">
        {pr && dec && input ? (
          <>
            <p className="text-xs text-dim">
              Judged {ago(dec.createdAt, now)} on commit <span className="code">{dec.headSha.slice(0, 8)}</span> under policy <span className="code">{dec.policyHash.slice(0, 8)}</span>
            </p>
            <GateFlow heading={false} steps={gateChain(pr)} />
            <PrWhy rows={reasonRows(input)} concerns={dec.llm?.concerns ?? []} policy={dec.policySource} riskTone={riskTone} />
            {pr.history.length > 1 && (
              <p className="text-xs text-dim">
                The gate decided {pr.history.length} times on this pull request.{' '}
                <Link href={prPageHref(pr.project, tp.number)} className="text-masna underline-offset-2 hover:underline">
                  See the earlier decisions
                </Link>
              </p>
            )}
          </>
        ) : (
          prError ? <p className="text-[13px] text-dim">The gate’s steps could not be read: {prError}</p> : <Skeleton layout="lines" rows={3} label="Reading the gate’s steps" />
        )}
      </div>
    </details>
  );
}
