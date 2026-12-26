'use client';

// The one bar at the bottom of a task: what state it is in, in a line, and the next thing to do
// about it. It is there only while the task waits for the person or is stuck (lib/taskHead.ts
// decides, and writes the line); the buttons are the task's own actions and, for an open pull
// request, sending it back to the agent with a note or approving and merging it. A stuck task
// offers more rounds and a hint for the agents.

import { ArrowUpRight, ChevronUp } from 'lucide-react';
import { useRef, useState } from 'react';
import type { PrDetail, TaskDetail } from '@api/types.ts';
import { mergeOffer } from '../../lib/approve';
import { needsPerson, prInput } from '../../lib/prStatus';
import { RISK_LABEL } from '../../lib/reasons';
import { barLine, noteOffer, type BarTone } from '../../lib/taskHead';
import { prUrl, safeHttp } from '../../lib/words';
import { useSession } from '../LiveProvider';
import { ApproveMergeDialog } from '../pr/ApproveMergeDialog';
import { TaskActions } from '../TaskActions';
import { Button } from '../ui/button';
import { NoteDialog } from './NoteDialog';
import { PullRequestDialog } from './PullRequest';

const DOT: Record<BarTone, string> = { you: 'bg-you', bad: 'bg-bad', ok: 'bg-ok', masna: 'bg-masna', idle: 'bg-faint' };

export function ActionBar({ detail, pr, prError = null, onPrChanged, className = '' }: {
  detail: TaskDetail;
  /** The task's pull request in full, once it is read. */
  pr: PrDetail | null;
  /** Why the pull request could not be read, when it could not. */
  prError?: string | null;
  /** After something about the pull request changed here: read it again. */
  onPrChanged?: () => void;
  className?: string;
}) {
  const { session } = useSession();
  const [confirming, setConfirming] = useState(false);
  const [writing, setWriting] = useState(false);
  const [showingPr, setShowingPr] = useState(false);
  const noteButton = useRef<HTMLButtonElement>(null);
  const line = barLine(detail, pr);
  if (!line) return null;
  const note = noteOffer(detail, Boolean(session?.can.approve));

  const t = detail.task;
  const d = pr?.history[0];
  const gh = pr && t.prNumber ? (safeHttp(d?.url) ?? prUrl(pr.repo, t.prNumber)) : safeHttp(t.prUrl);
  const open = pr ? !pr.outcome || pr.outcome.state === 'open' : false;
  const offer =
    pr && d && t.state === 'pr_open'
      ? mergeOffer({ open, verdict: d.verdict, ci: pr.ci, mayMerge: Boolean(session?.can.merge), mergeBlocked: pr.mergeBlocked, approvedBy: pr.approvedBy, needsPerson: needsPerson(prInput(pr, false)), onGitHub: Boolean(gh) })
      : null;
  const risk = d ? (RISK_LABEL[d.finalTier as keyof typeof RISK_LABEL] ?? d.finalTier) : '';

  const hint = offer?.hint ? ` ${offer.hint.replace(/\.?$/, '.')}` : '';
  const off = note?.blocked ? ` ${note.label} is off: ${note.blocked}` : '';
  // A wide bar says it in a sentence; a narrower one (beside the list on a laptop, beside an agent
  // run, on a phone) in a few words, with the rest one press away in the pull request's panel. The
  // narrowest stacks: the line, then the buttons in a row of their own. Which it is goes by the
  // bar's own width, not the window's.
  const words = (
    <>
      <span aria-hidden className={`size-2 shrink-0 rounded-full ${DOT[line.tone]}`} />
      <span className="min-w-0 flex-1 truncate @3xl:hidden">{line.short}</span>
      <span className="hidden min-w-0 @3xl:line-clamp-2">
        {line.text}
        {(hint || off) && (
          <span className="text-faint">
            {hint}
            {off}
          </span>
        )}
      </span>
    </>
  );
  const said = `${line.text}${hint}${off}`;

  return (
    <div
      role="group"
      aria-label="What to do next"
      className={`@container border-t border-line pt-1.5 pb-[max(6px,env(safe-area-inset-bottom))] md:pt-2.5 md:pb-[max(10px,env(safe-area-inset-bottom))] ${className}`}
      style={{ background: 'color-mix(in srgb, var(--panel) 80%, var(--sunk))' }}
    >
      <div className="flex flex-col gap-x-2 gap-y-1 @[540px]:flex-row @[540px]:flex-wrap @[540px]:items-center @[540px]:gap-y-2">
        {/* With a pull request the line is the way to its own facts: what it waits for, its branch. */}
        {detail.pr ? (
          <div className="flex min-w-0 @[540px]:min-w-[180px] @[540px]:flex-1">
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setShowingPr(true)}
              title={`${said} Pull request #${detail.pr.number}: what has to be true before it merges, and its branch.`}
              className="group -ml-2 flex min-h-7 w-[calc(100%+0.5rem)] min-w-0 items-center gap-2 rounded-md py-1 pr-1.5 pl-2 text-left text-[13px] text-dim hover:bg-sunk hover:text-ink max-md:min-h-10 @[540px]:-my-1 @[540px]:w-auto"
            >
              {words}
              <span className="inline-flex shrink-0 items-center gap-0.5 text-xs whitespace-nowrap text-faint group-hover:text-ink">
                <span className="sr-only">Open </span>PR #{detail.pr.number}
                <ChevronUp aria-hidden className="size-3.5" />
              </span>
            </button>
          </div>
        ) : (
          <p title={said} className="flex min-h-7 min-w-0 items-center gap-2 text-[13px] text-dim @[540px]:min-w-[180px] @[540px]:flex-1">
            {words}
          </p>
        )}
        {/* In a narrow bar the buttons are a row of their own and the main one takes what is left of it. */}
        <div className="flex flex-wrap items-center justify-end gap-2 @max-[540px]:[&>[data-slot=button]:last-of-type]:flex-1 @[540px]:contents">
          {t.state === 'pr_open' && gh && offer?.kind !== 'github' && (
            <Button asChild variant="ghost" className="hidden @3xl:inline-flex">
              <a href={gh} target="_blank" rel="noreferrer">
                Open on GitHub
                <ArrowUpRight aria-hidden className="size-3.5" />
              </a>
            </Button>
          )}
          {/* Stopping the task is always possible, and only a stuck task offers it as a button of its own, where there is room for one. */}
          <TaskActions detail={detail} {...(t.state === 'stuck' ? { narrowMenu: ['cancel'] } : { menu: ['cancel'] })} quietRetry={note?.kind === 'hint'}>
            {note && (
              <Button ref={noteButton} type="button" variant={note.kind === 'hint' ? 'default' : 'outline'} onClick={() => setWriting(true)} disabled={note.blocked !== null} aria-label={note.label}>
                <span className="@[540px]:hidden">{note.short}</span>
                <span className="hidden @[540px]:inline">{note.label}</span>
              </Button>
            )}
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
        </div>
      </div>
      {note && <NoteDialog task={t.id} kind={note.kind} pr={t.prNumber} moreRounds={detail.asks?.moreRounds} open={writing} onOpenChange={setWriting} returnFocus={noteButton} />}
      <PullRequestDialog d={detail} pr={pr} prError={prError} onPrChanged={() => onPrChanged?.()} open={showingPr} onOpenChange={setShowingPr} />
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
