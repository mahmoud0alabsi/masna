'use client';

// The Proof tab: the evidence behind the change, for a person who wants to check it. Each group
// has a title and one line that says how it went: the test run, the checks GitHub reports, the
// tests written first, the visual check's pictures, the plan step by step, how the gate decided,
// and the pull request's own facts (what has to be true before it merges, its branch, what
// happened after the merge). Nothing here asks for a decision: what must be known before
// deciding is repeated at the top of the Review tab.

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import type { CheckState, PrDetail, TaskDetail } from '@api/types.ts';
import { ago } from '../../lib/format';
import { gateChain } from '../../lib/gateChain';
import type { Tone } from '../../lib/projects';
import { proofSummary, testGroups, type ProofLine, type ProofTone } from '../../lib/proof';
import { prInput, prStatus, reasonRows } from '../../lib/prStatus';
import { prPageHref } from '../../lib/route';
import { outcomeText, plural, prUrl, safeHttp } from '../../lib/words';
import { useSession } from '../LiveProvider';
import { BranchCard } from '../pr/BranchCard';
import { GateFlow } from '../pr/GateFlow';
import { MergeChecks } from '../pr/MergeBox';
import { PrWhy } from '../pr/PrWhy';
import { StatusLight } from '../StatusLight';
import { WatchBlock } from '../WatchBlock';
import { Screens, Step } from './ProofParts';
import { TestsFirstBody } from './TestsFirst';

const H = 'text-[13px] font-[550]';
const LINE_INK: Record<ProofTone, string> = { ok: 'text-ok', bad: 'text-bad', you: 'text-you', dim: 'text-dim' };
const CHECK: Record<CheckState, [Tone, string]> = { success: ['done', 'Passed'], failure: ['stuck', 'Failed'], pending: ['working', 'Running'], neutral: ['idle', 'Neutral'] };
/** A list in one outlined box, as the Review tab's file list is. */
const BOX = 'overflow-hidden rounded-[10px] bg-panel ring-1 ring-line ring-inset';

/** One group of evidence: its title, how it went in one line, then the evidence itself. */
function Group({ id, title, line, children }: { id: string; title: string; line?: ProofLine | null; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-24">
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id={`${id}-h`} className={H}>
          {title}
        </h3>
        {line && (
          <span className={`inline-flex items-center gap-1.5 text-xs ${LINE_INK[line.tone]}`}>
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
            {line.text}
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

/** The test run Masna made itself: the command, how long it took, and the tests the change added. */
function TestRun({ p }: { p: NonNullable<TaskDetail['proof']> }) {
  const r = p.receipt;
  if (!r || !r.command) return <p className="border-t border-line py-[11px] text-[13px] text-dim">The policy has no test command, so no tests ran.</p>;
  const groups = testGroups(r.changedTests);
  const added = r.changedTests.names.length;
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-[11px]">
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-dim">
        <code className="code rounded bg-sunk px-1.5 py-0.5 break-all text-ink">{r.command}</code>
        <span>
          took {Math.round(r.seconds)}s · exit {r.exitCode}
          {p.commit && (
            <>
              {' '}
              · on commit <code className="code">{p.commit.slice(0, 7)}</code>
            </>
          )}
        </span>
      </p>
      {!p.commit && <p className="text-[13px] text-bad">The tests did not run on the pushed commit: what passed is not quite what you would merge.</p>}
      {r.changedByTests.length > 0 && <p className="text-[13px] text-bad">The test run changed files: {r.changedByTests.join(', ')}</p>}
      {groups.length > 0 && (
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1 text-[13px] text-dim hover:text-ink [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden className="size-3.5 transition-transform group-open:rotate-90" />
            {plural(added, 'new or changed test')}
          </summary>
          <div className="flex flex-col gap-2 pt-1 pl-5">
            {groups.map((g, i) => (
              <div key={i} className="min-w-0">
                {(g.suite || g.file) && (
                  <p className="flex flex-wrap items-baseline gap-x-2 text-xs">
                    {g.suite && <code className="code font-semibold">{g.suite}</code>}
                    {g.file && <span className="break-all text-dim">{g.file}</span>}
                  </p>
                )}
                <ul className="list-disc pl-4 text-[12.5px]">
                  {g.names.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

/** The checks GitHub reports on the open pull request's commit, by name. */
function GitHubChecks({ pr }: { pr: NonNullable<TaskDetail['pr']> }) {
  if (!pr.checksLive) return <p className="border-t border-line py-[11px] text-[13px] text-dim">GitHub could not be read just now, so the checks are not listed.</p>;
  if (pr.checks.length === 0) return <p className="border-t border-line py-[11px] text-[13px] text-dim">No checks ran on this commit.</p>;
  return (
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
  );
}

export function ProofTab({ d, pr, prError, now, onPrChanged }: {
  d: TaskDetail;
  /** The task's pull request in full, once it is read. */
  pr: PrDetail | null;
  prError: string | null;
  now: number;
  onPrChanged: () => void;
}) {
  const { session } = useSession();
  const t = d.task;
  const p = d.proof;
  const tp = d.pr;
  const sum = proofSummary(d);
  const s = p?.screenshots;
  const dec = pr?.history[0];
  const gh = tp ? (safeHttp(dec?.url) ?? (pr ? prUrl(pr.repo, tp.number) : safeHttp(tp.url))) : null;
  const open = tp?.state === 'open' && (!pr?.outcome || pr.outcome.state === 'open');
  const input = pr && dec ? prInput(pr, Boolean(session?.can.merge) && !pr.mergeBlocked && !pr.approvedBy) : null;
  const status = input ? prStatus(input) : null;
  const riskTone = dec?.finalTier === 'high' ? 'text-bad' : dec?.finalTier === 'medium' ? 'text-you' : 'text-ok';
  return (
    <div id="proof" className="flex scroll-mt-24 flex-col gap-7">
      {p && (
        <Group id="tests" title="Tests" line={sum.tests}>
          <TestRun p={p} />
        </Group>
      )}
      {tp && tp.state === 'open' && (tp.checksLive || tp.gate) && (
        <Group id="checks" title="Checks on GitHub" line={sum.checks}>
          <GitHubChecks pr={tp} />
        </Group>
      )}
      {d.tests && t.state !== 'test_review' && (
        <Group id="tests-first" title="Tests written first" line={sum.first}>
          <TestsFirstBody d={d} folded />
        </Group>
      )}
      {s && (
        <Group id="screens" title="Visual check" line={sum.screens}>
          {'error' in s ? (
            <p className="border-t border-line py-[11px] text-[13px] text-bad">The visual check did not run: {s.error}</p>
          ) : (
            <div className="border-t border-line pt-[11px]">
              {s.problems && s.problems.length > 0 && (
                <ul className="mb-2.5 list-disc pl-5 text-[13px] text-bad">
                  {s.problems.map((x) => (
                    <li key={`${x.view} ${x.text}`}>
                      <code className="code">{x.view}</code>: {x.text}
                    </li>
                  ))}
                </ul>
              )}
              {s.notes?.map((n) => (
                <p key={n} className="pb-2 text-xs text-dim">
                  {n}
                </p>
              ))}
              <Screens taskId={t.id} s={s} />
            </div>
          )}
        </Group>
      )}
      {p && (
        <Group id="checklist" title="Plan, step by step" line={sum.plan}>
          {!p.hasSteps ? (
            <p className="border-t border-line py-[11px] text-[13px] text-dim">This task’s plan has no step list.</p>
          ) : !p.checklist ? (
            <p className="border-t border-line py-[11px] text-[13px] text-bad">The reviewer did not give a usable checklist.</p>
          ) : (
            <ol className={BOX}>
              {p.checklist.map((c) => (
                <Step key={c.step} c={c} />
              ))}
            </ol>
          )}
        </Group>
      )}
      {tp && pr && dec && input ? (
        <>
          <div id="gate" className="flex scroll-mt-24 flex-col gap-4">
            <GateFlow
              steps={gateChain(pr)}
              meta={
                <>
                  {sum.gate && <span className={LINE_INK[sum.gate.tone]}>{sum.gate.text} · </span>}
                  commit <span className="code">{dec.headSha.slice(0, 8)}</span> · policy <span className="code">{dec.policyHash.slice(0, 8)}</span> · {ago(dec.createdAt, now)}
                </>
              }
            />
            <PrWhy rows={reasonRows(input)} concerns={dec.llm?.concerns ?? []} policy={dec.policySource} riskTone={riskTone} />
            {pr.history.length > 1 && (
              <p className="text-xs text-dim">
                The gate decided {pr.history.length} times on this pull request.{' '}
                <Link href={prPageHref(pr.project, tp.number)} className="text-masna underline-offset-2 hover:underline">
                  See the earlier decisions
                </Link>
              </p>
            )}
          </div>
          <Group id="pull-request" title={open ? 'Before it merges' : `Pull request #${tp.number}`} line={status ? { text: status.lead || status.title, tone: 'dim' } : null}>
            {status && status.checks.length > 0 ? <MergeChecks checks={status.checks} gh={gh} /> : <p className="border-t border-line py-[11px] text-[13px] text-dim">On GitHub: {outcomeText(pr.outcome, true)}</p>}
            <div className="mt-3 grid gap-3 [&>*]:min-w-0 md:grid-cols-2">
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
          </Group>
        </>
      ) : (
        tp && (
          <Group id="gate" title="The gate" line={sum.gate}>
            <p className="border-t border-line py-[11px] text-[13px] text-dim">
              {tp.gate ? `The gate judged pull request #${tp.number}.` : `The gate has not judged pull request #${tp.number} yet.`}
              {prError && !pr ? ` Its details could not be read: ${prError}` : !pr ? ' Reading its details…' : ''}
            </p>
          </Group>
        )
      )}
    </div>
  );
}
