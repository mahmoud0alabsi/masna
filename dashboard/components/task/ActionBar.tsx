'use client';

// The one bar at the bottom of a task: what state it is in, in a line, and the next thing to do
// about it. It is there only while the task waits for the person or is stuck (lib/taskHead.ts
// decides, and writes the line); the buttons are the task's own actions and, for an open pull
// request, approving and merging it.

import { ArrowUpRight } from 'lucide-react';
import { useState } from 'react';
import type { PrDetail, TaskDetail } from '@api/types.ts';
import { mergeOffer } from '../../lib/approve';
import { needsPerson, prInput } from '../../lib/prStatus';
import { RISK_LABEL } from '../../lib/reasons';
import { barLine, type BarTone } from '../../lib/taskHead';
import { prUrl, safeHttp } from '../../lib/words';
import { useSession } from '../LiveProvider';
import { ApproveMergeDialog } from '../pr/ApproveMergeDialog';
import { TaskActions } from '../TaskActions';
import { Button } from '../ui/button';

const DOT: Record<BarTone, string> = { you: 'bg-you', bad: 'bg-bad', ok: 'bg-ok', masna: 'bg-masna', idle: 'bg-faint' };

export function ActionBar({ detail, pr, className = '' }: { detail: TaskDetail; /** The task's pull request in full, once it is read. */ pr: PrDetail | null; className?: string }) {
  const { session } = useSession();
  const [confirming, setConfirming] = useState(false);
  const line = barLine(detail, pr);
  if (!line) return null;

  const t = detail.task;
  const d = pr?.history[0];
  const gh = pr && t.prNumber ? (safeHttp(d?.url) ?? prUrl(pr.repo, t.prNumber)) : safeHttp(t.prUrl);
  const open = pr ? !pr.outcome || pr.outcome.state === 'open' : false;
  const offer =
    pr && d && t.state === 'pr_open'
      ? mergeOffer({ open, verdict: d.verdict, ci: pr.ci, mayMerge: Boolean(session?.can.merge), mergeBlocked: pr.mergeBlocked, approvedBy: pr.approvedBy, needsPerson: needsPerson(prInput(pr, false)), onGitHub: Boolean(gh) })
      : null;
  const risk = d ? (RISK_LABEL[d.finalTier as keyof typeof RISK_LABEL] ?? d.finalTier) : '';

  return (
    <div
      role="group"
      aria-label="What to do next"
      className={`sticky bottom-0 z-10 flex flex-wrap items-center gap-2 border-t border-line py-2.5 ${className}`}
      style={{ background: 'color-mix(in srgb, var(--panel) 80%, var(--sunk))' }}
    >
      <p className="flex min-w-[180px] flex-1 items-center gap-2 text-[13px] text-dim">
        <span aria-hidden className={`size-2 shrink-0 rounded-full ${DOT[line.tone]}`} />
        <span className="min-w-0">
          {line.text}
          {offer?.hint && <span className="text-faint"> {offer.hint.replace(/\.?$/, '.')}</span>}
        </span>
      </p>
      {t.state === 'pr_open' && gh && offer?.kind !== 'github' && (
        <Button asChild variant="ghost">
          <a href={gh} target="_blank" rel="noreferrer">
            Open on GitHub
            <ArrowUpRight aria-hidden className="size-3.5" />
          </a>
        </Button>
      )}
      {/* Stopping the task is always possible, and only a stuck task offers it as a button of its own. */}
      <TaskActions detail={detail} menu={t.state === 'stuck' ? undefined : ['cancel']}>
        {offer?.kind === 'here' && (
          <Button type="button" onClick={() => setConfirming(true)} disabled={offer.blocked !== null} title={offer.blocked ?? undefined}>
            Approve and merge
          </Button>
        )}
        {offer?.kind === 'github' && gh && (
          <Button asChild>
            <a href={`${gh}/files`} target="_blank" rel="noreferrer">
              Review on GitHub
              <ArrowUpRight aria-hidden className="size-3.5" />
            </a>
          </Button>
        )}
      </TaskActions>
      {pr && d && t.prNumber && (
        <ApproveMergeDialog
          project={pr.project}
          items={[{ pr: t.prNumber, title: d.title, headSha: d.headSha, risk: risk.toLowerCase(), ...(pr.branch.name && !pr.branch.fromFork ? { branch: `Branch ${pr.branch.name} will be ${pr.branch.willDelete ? 'deleted' : 'kept'} after merge.` } : {}) }]}
          open={confirming}
          onOpenChange={setConfirming}
        />
      )}
    </div>
  );
}
