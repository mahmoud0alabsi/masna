'use client';

// The Review tab: what a person reads before they decide. Why the task needs them first, then
// what to read of the change, the reviewers' findings, the
// proof (tests, pictures, the plan checklist), the tests written first, and the pull request's
// own facts: what has to be true before it merges, how the gate decided, and what happens to the
// branch. The button that approves is on the action bar, not here.

import { prPageHref } from '../../lib/route';
import Link from 'next/link';
import type { CheckState, DiffView, PrDetail, TaskDetail } from '@api/types.ts';
import { CircleAlert } from 'lucide-react';
import { findingList } from '../../lib/findings';
import { ago } from '../../lib/format';
import { gateChain } from '../../lib/gateChain';
import type { Tone } from '../../lib/projects';
import { prInput, prStatus, reasonRows, summary } from '../../lib/prStatus';
import { stillFailing, stuckHelp, type Why } from '../../lib/taskHead';
import { outcomeText, plural, prUrl, safeHttp, VERDICT_LABELS } from '../../lib/words';
import { useSession } from '../LiveProvider';
import { BranchCard } from '../pr/BranchCard';
import { GateFlow } from '../pr/GateFlow';
import { MergeChecks } from '../pr/MergeBox';
import { PrWhy } from '../pr/PrWhy';
import { StatusLight } from '../StatusLight';
import { WatchBlock } from '../WatchBlock';
import { Findings } from './Findings';
import { ProofTab } from './ProofTab';
import { TestsFirst } from './TestsFirst';
import { WhatToRead } from './WhatToRead';
import { WhyBox } from './WhyBox';

const H = 'text-[13px] font-[550]';
const CHECK: Record<CheckState, [Tone, string]> = { success: ['done', 'Passed'], failure: ['stuck', 'Failed'], pending: ['working', 'Running'], neutral: ['idle', 'Neutral'] };

/** The checks GitHub reports on the PR's commit, by name. */
function GitHubChecks({ pr }: { pr: NonNullable<TaskDetail['pr']> }) {
  if (pr.state !== 'open' || (!pr.checksLive && !pr.gate)) return null;
  return (
    <div className="flex flex-col gap-1">
      <h3 className={H}>Checks on GitHub</h3>
      {!pr.checksLive ? (
        <p className="text-[13px] text-dim">GitHub could not be read just now, so the checks are not listed.</p>
      ) : pr.checks.length === 0 ? (
        <p className="text-[13px] text-dim">No checks ran on this commit.</p>
      ) : (
        <ul className="flex flex-col">
          {pr.checks.map((c) => (
            <li key={c.name} className="flex min-w-0 items-center justify-between gap-3 border-t border-line py-2 text-[13px]">
              <span className="truncate" title={c.name}>
                {c.name}
              </span>
              <StatusLight tone={CHECK[c.state][0]} label={CHECK[c.state][1]} className="shrink-0 text-xs text-dim" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The pull request's part of the review: merge checks, the gate's decision, its reasons, the branch. */
function PullRequest({ d, pr, error, now, sentence, onChanged }: { d: TaskDetail; pr: PrDetail | null; error: string | null; now: number; sentence: boolean; onChanged: () => void }) {
  const { session } = useSession();
  const tp = d.pr!;
  const p = encodeURIComponent(d.task.project);
  if (!pr || !pr.history.length) {
    const verdict = tp.gate ? (VERDICT_LABELS[tp.gate.verdict as keyof typeof VERDICT_LABELS] ?? tp.gate.verdict) : null;
    return (
      <section aria-labelledby="pr-h" className="flex flex-col gap-2">
        <h3 id="pr-h" className={H}>
          Pull request #{tp.number}
        </h3>
        <p className="text-[13px] text-dim">
          {tp.gate ? `The gate rated it ${tp.gate.tier} risk: ${verdict}.` : 'The gate has not judged this pull request yet.'}
          {error && !pr ? ` Its details could not be read: ${error}` : ''}
        </p>
        <GitHubChecks pr={tp} />
      </section>
    );
  }
  const dec = pr.history[0];
  const gh = safeHttp(dec.url) ?? prUrl(pr.repo, tp.number);
  const open = !pr.outcome || pr.outcome.state === 'open';
  const input = prInput(pr, Boolean(session?.can.merge) && !pr.mergeBlocked && !pr.approvedBy);
  const status = prStatus(input);
  const riskTone = dec.finalTier === 'high' ? 'text-bad' : dec.finalTier === 'medium' ? 'text-you' : 'text-ok';
  return (
    <>
      <section aria-labelledby="pr-h" className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 id="pr-h" className={H}>
            {open ? 'Before it merges' : `Pull request #${tp.number}`}
          </h3>
          <span className="text-xs text-dim">
            {status.title}
            {status.lead ? ` · ${status.lead}` : ''}
          </span>
        </div>
        {status.checks.length > 0 ? <MergeChecks checks={status.checks} gh={gh} /> : <p className="border-t border-line py-2.5 text-[13px] text-dim">On GitHub: {outcomeText(pr.outcome, true)}</p>}
      </section>
      <GitHubChecks pr={tp} />
      <GateFlow
        steps={gateChain(pr)}
        meta={
          <>
            commit <span className="code">{dec.headSha.slice(0, 8)}</span> · policy <span className="code">{dec.policyHash.slice(0, 8)}</span> · {ago(dec.createdAt, now)}
          </>
        }
      />
      <PrWhy sentence={sentence ? summary(input) : undefined} rows={reasonRows(input)} concerns={dec.llm?.concerns ?? []} policy={dec.policySource} riskTone={riskTone} />
      <BranchCard project={pr.project} pr={tp.number} open={open} b={pr.branch} gh={gh} onDone={onChanged} />
      {pr.watch && (
        <section aria-labelledby="after-h" className="flex flex-col gap-2 rounded-xl bg-sunk p-4 ring-1 ring-line ring-inset">
          <h3 id="after-h" className={H}>
            After the merge
          </h3>
          <WatchBlock watch={pr.watch} repo={pr.repo} />
        </section>
      )}
      {pr.history.length > 1 && (
        <p className="text-xs text-dim">
          The gate decided {pr.history.length} times on this pull request.{' '}
          <Link href={prPageHref(pr.project, tp.number)} className="text-masna underline-offset-2 hover:underline">
            See the earlier decisions
          </Link>
        </p>
      )}
    </>
  );
}

/** A stuck task: the tests its last run names as failing, and what usually gets it going again. */
function Stuck({ d }: { d: TaskDetail }) {
  const failing = stillFailing(d.runs);
  const help = stuckHelp(d.task);
  return (
    <>
      {failing.length > 0 && (
        <section aria-labelledby="failing-h">
          <h3 id="failing-h" className={`mb-2 ${H}`}>
            Still failing
          </h3>
          <ul className="overflow-hidden rounded-[10px] bg-panel ring-1 ring-line ring-inset">
            {failing.map((f, i) => (
              <li key={i} className={`flex items-start gap-2.5 px-3 py-[9px] text-[13px] ${i ? 'border-t border-line' : ''}`}>
                <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-faint" />
                {f.file && <span className="font-mono text-[12.5px] whitespace-nowrap text-dim">{f.file}</span>}
                <span className="min-w-0 flex-1 text-dim [overflow-wrap:anywhere]">{f.name}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {help && (
        <section aria-labelledby="helps-h">
          <h3 id="helps-h" className={`mb-2 ${H}`}>
            What usually helps
          </h3>
          <p className="max-w-[62ch] text-[13px]">{help}</p>
        </section>
      )}
    </>
  );
}

export function ReviewTab({ d, pr, prError, now, why, ruleHref, onPrChanged, diff, onOpenFile }: {
  d: TaskDetail;
  /** The pull request's files and how they split into what to read, once read. */
  diff?: DiffView | null;
  /** Opens a file in the Changes tab, or the tab itself. */
  onOpenFile?: (path?: string) => void;
  /** The task's pull request in full, once it is read. */
  pr: PrDetail | null;
  prError: string | null;
  now: number;
  /** Why the task needs the person, when this is the tab that says it. */
  why: Why | null;
  ruleHref: string;
  onPrChanged: () => void;
}) {
  const t = d.task;
  const finished = t.state === 'done' || t.state === 'cancelled';
  const reviewed = d.history.some((s) => s.part === 'review' && s.kind !== 'now');
  const testsFirst = <TestsFirst d={d} />;
  return (
    <div className="flex flex-col gap-[22px]">
      {why && <WhyBox why={why} ruleHref={ruleHref} />}
      {diff && onOpenFile && <WhatToRead diff={diff} onOpen={onOpenFile} />}
      {t.state === 'stuck' && <Stuck d={d} />}
      {t.state === 'test_review' && testsFirst}
      {(t.findings.length > 0 || reviewed) && (
        <Findings list={findingList(t.findings)} repo={d.project?.repo} commit={d.proof?.commit ?? d.decision?.headSha} rounds={t.fixRounds > 0 ? plural(t.fixRounds, 'fix round') : undefined} task={t.id} state={t.state} asks={d.asks} />
      )}
      {d.proof && <ProofTab taskId={t.id} p={d.proof} findings={t.findings} open={!finished} findingsListed />}
      {t.state !== 'test_review' && testsFirst}
      {/* The box at the top already leads with the gate's sentence, so it is not said again below. */}
      {d.pr && <PullRequest d={d} pr={pr} error={prError} now={now} sentence={!(why && pr)} onChanged={onPrChanged} />}
    </div>
  );
}
