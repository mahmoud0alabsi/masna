'use client';

import Link from 'next/link';
import type { CheckState, TaskDetail } from '@api/types.ts';
import type { Tone } from '../../lib/projects';
import { plural, VERDICT_LABELS } from '../../lib/words';
import { taskActions, whoMayApprove } from '../../lib/tasks';
import { useSession } from '../LiveProvider';
import { StatusLight } from '../StatusLight';
import { TaskActions } from '../TaskActions';
import { TestsFirst } from './TestsFirst';

const BOX = 'flex flex-col gap-2 rounded-lg border border-line bg-panel p-4';
const H = 'text-sm font-semibold';
const CHECK: Record<CheckState | 'none', [Tone, string]> = {
  success: ['done', 'Passed'],
  failure: ['stuck', 'Failed'],
  pending: ['working', 'Running'],
  neutral: ['idle', 'Neutral'],
  none: ['idle', 'No checks'],
};
const PR_STATE = { open: 'Open', merged: 'Merged', closed: 'Closed' } as const;

function Missing({ why }: { why: string }) {
  return (
    <p className="text-sm text-dim">
      <span className="mono">—</span> {why}
    </p>
  );
}

/** What the task waits for you to do, with its buttons. The task page shows it above everything else. */
export function NextForYou({ d }: { d: TaskDetail }) {
  const { session } = useSession();
  const t = d.task;
  const blocked = t.state === 'plan_review' && !d.canApproveHere;
  const actions = session ? taskActions(t, session.can) : [];
  // Who may approve is shown to every viewer while the plan waits, even one who cannot act.
  if (t.state !== 'plan_review' && (!session || actions.length === 0)) return null;
  const reason =
    t.state === 'plan_review'
      ? 'The plan waits for approval.'
      : t.state === 'stuck'
        ? `The task is stuck: ${t.stuckReason ?? 'no reason recorded'}.`
        : t.state === 'test_review'
          ? d.tests?.waiting?.why === 'dispute'
            ? 'The builder says a test is wrong. Approve keeps the test as it is; or ask for other tests.'
            : d.tests?.waiting?.why === 'not_red'
              ? 'The new tests already pass on the old code, so they may not test the change.'
              : 'Read the tests below before anything is built.'
          : null;
  return (
    <section aria-labelledby="next-h" className={`${BOX} ${t.state === 'stuck' ? 'border-st-stuck/50 bg-st-stuck/5' : 'border-st-needs/60 bg-st-needs/5'}`}>
      <h2 id="next-h" className="text-base font-semibold">
        {t.state === 'plan_review' ? 'This plan waits for your approval' : t.state === 'stuck' ? 'This task is stuck' : t.state === 'test_review' ? 'The tests wait for you' : 'Next for you'}
      </h2>
      {reason && t.state !== 'plan_review' && <p className="text-sm">{reason}</p>}
      {t.state === 'plan_review' && (
        <p className={`text-xs ${d.need !== null && !Array.isArray(d.need) ? 'text-st-stuck' : 'text-dim'}`}>{whoMayApprove(d.need)}</p>
      )}
      {session && actions.length === 0 && blocked && d.approveNote && (
        <p className="rounded-md border border-st-needs/40 bg-st-needs/10 px-3 py-2 text-xs text-ink">{d.approveNote}</p>
      )}
      {session && actions.length > 0 && <TaskActions detail={d} />}
    </section>
  );
}

function PullRequest({ d }: { d: TaskDetail }) {
  const pr = d.pr;
  if (!pr) return null;
  const p = encodeURIComponent(d.task.project);
  const verdict = pr.gate ? (VERDICT_LABELS[pr.gate.verdict as keyof typeof VERDICT_LABELS] ?? pr.gate.verdict) : null;
  const merged = pr.state === 'merged' ? (pr.mergedBy === 'factory' ? 'Merged by factory' : pr.mergedBy === 'person' ? 'Merged by you' : 'Merged') : PR_STATE[pr.state];
  return (
    <section aria-labelledby="pr-h" className={BOX}>
      <h2 id="pr-h" className={`${H} flex flex-wrap items-baseline gap-x-2`}>
        Pull request
        <Link href={`/p/${p}/prs/${pr.number}`} className="mono text-xs font-normal text-st-working underline underline-offset-2">
          #{pr.number}
        </Link>
        {pr.url && (
          <a href={pr.url} target="_blank" rel="noreferrer" className="text-xs font-normal text-st-working underline underline-offset-2">
            GitHub
          </a>
        )}
      </h2>
      <p className="text-sm">{merged}</p>
      <p className="text-sm">
        {pr.gate ? (
          <>
            Gate: <span className="mono">{pr.gate.tier}</span> risk, {verdict}.{' '}
            <Link href={`/p/${p}/prs/${pr.number}`} className="text-xs text-st-working underline underline-offset-2">
              See why
            </Link>
          </>
        ) : (
          <span className="text-dim">The gate has not judged this PR yet.</span>
        )}
      </p>
      <h3 className="mt-1 text-xs font-semibold">Checks</h3>
      {!pr.gate && !pr.checksLive ? (
        <p className="text-sm text-dim">No checks read yet.</p>
      ) : pr.checksLive ? (
        pr.checks.length ? (
          <ul className="flex flex-col gap-1 text-sm">
            {pr.checks.map((c) => (
              <li key={c.name} className="flex min-w-0 justify-between gap-2">
                <span className="truncate" title={c.name}>
                  {c.name}
                </span>
                <StatusLight tone={CHECK[c.state][0]} label={CHECK[c.state][1]} className="shrink-0 text-xs text-dim" />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-dim">No checks ran on this commit.</p>
        )
      ) : (
        <>
          <p className="text-xs text-st-needs">Checks unavailable, showing the last known result.</p>
          <StatusLight tone={CHECK[pr.combined][0]} label={CHECK[pr.combined][1]} className="text-sm" />
        </>
      )}
    </section>
  );
}

function Tests({ d }: { d: TaskDetail }) {
  const r = d.proof?.receipt;
  return (
    <section aria-labelledby="tests-h" className={BOX}>
      <h2 id="tests-h" className={H}>
        Tests
      </h2>
      {!r || !r.command ? (
        <Missing why="No test run recorded." />
      ) : (
        <>
          <StatusLight tone={r.ok ? 'done' : 'stuck'} label={r.ok ? 'Passed' : 'Failed'} className="text-sm" />
          <p className="mono text-xs">
            {r.counts ? (
              <>
                <span className="text-st-done">{r.counts.passed} passed</span> · <span className={r.counts.failed ? 'text-st-stuck' : ''}>{r.counts.failed} failed</span> ·{' '}
                {r.counts.skipped} skipped
              </>
            ) : (
              'Counts not recognised'
            )}
          </p>
          <p className="text-xs text-dim">
            <code className="code text-ink">{r.command}</code> in <span className="code">{Math.round(r.seconds)}s</span>
          </p>
        </>
      )}
    </section>
  );
}

function ChangedFiles({ d }: { d: TaskDetail }) {
  const files = d.pr?.files ?? [];
  return (
    <section aria-labelledby="files-h" className={BOX}>
      <h2 id="files-h" className={H}>
        Changed files {files.length > 0 && <span className="mono text-xs font-normal text-dim">{files.length}</span>}
      </h2>
      {files.length === 0 ? (
        <Missing why={d.pr ? 'The gate has not read this PR’s files yet.' : 'No pull request yet.'} />
      ) : (
        <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto text-xs">
          {files.map((f) => (
            <li key={f.path} className="flex min-w-0 justify-between gap-3">
              <span className="code truncate" title={f.path}>
                {f.path}
              </span>
              <span className="mono shrink-0">
                <span className="text-st-done">+{f.additions}</span> <span className="text-st-stuck">−{f.deletions}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ReviewerNotes({ d }: { d: TaskDetail }) {
  const t = d.task;
  const notes = [...t.findings].sort((a, b) => Number(b.severity === 'blocking') - Number(a.severity === 'blocking') || (b.priority ?? 0) - (a.priority ?? 0));
  return (
    <section id="findings" aria-labelledby="notes-h" className={`${BOX} scroll-mt-20`}>
      <h2 id="notes-h" className={H}>
        Reviewer notes {t.fixRounds > 0 && <span className="text-xs font-normal text-dim">after {plural(t.fixRounds, 'fix round')}</span>}
      </h2>
      {notes.length === 0 ? (
        <Missing why="The reviewer left no notes." />
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {notes.map((f, i) => (
            <li key={i}>
              <StatusLight
                tone={f.severity === 'blocking' ? 'stuck' : 'needs'}
                label={`${f.priority ? `P${f.priority} · ` : ''}${f.severity === 'blocking' ? 'Blocking' : 'Minor'}${f.confidence && f.confidence !== 'high' ? ` · ${f.confidence} confidence` : ''}${f.debate && f.debate !== 'agreed' ? ` · ${f.debate}` : ''}${f.foundBy ? ` · found by ${f.foundBy}` : ''}${f.author ? ` · from @${f.author}` : ''}`}
                className="text-xs text-dim"
              />
              {f.file && (
                <code className="code block truncate text-xs text-dim">
                  {f.file}
                  {f.lines ? `:${f.lines[0]}-${f.lines[1]}` : ''}
                </code>
              )}
              <p>{f.message.split('\n')[0]}</p>
              {f.challenge && <p className="mt-0.5 text-xs text-dim">Challenger: {f.challenge}</p>}
              {f.evidence && <pre className="code mt-1 max-h-24 overflow-auto rounded-md bg-raise px-2 py-1 text-xs whitespace-pre-wrap text-dim">{f.evidence}</pre>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Limits({ d }: { d: TaskDetail }) {
  const t = d.task;
  return (
    <section aria-labelledby="limits-h" className={BOX}>
      <h2 id="limits-h" className={H}>
        Limits
      </h2>
      <p className="text-sm">
        Fix rounds{' '}
        <span className="mono">
          {t.fixRounds} of {t.fixGrant}
        </span>
      </p>
    </section>
  );
}

/** What a person needs at a glance: their next step, the PR, tests, files, the reviewer's notes, limits. */
export function SidePanel({ d }: { d: TaskDetail }) {
  return (
    <aside aria-label="Task details" className="flex flex-col gap-4">
      <TestsFirst d={d} />
      <PullRequest d={d} />
      <Tests d={d} />
      <ChangedFiles d={d} />
      <ReviewerNotes d={d} />
      <Limits d={d} />
    </aside>
  );
}
