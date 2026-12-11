'use client';

import Link from 'next/link';
import type { TaskDetail } from '@api/types.ts';
import { ago, usd } from '../../lib/format';
import { plural, safeHttp, VERDICT_LABELS, verdictSignal } from '../../lib/words';
import { SignalBadge } from '../SignalBadge';
import { State } from '../State';
import { TaskActions } from '../TaskActions';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';

type Proof = NonNullable<TaskDetail['proof']>;
type Row = NonNullable<Proof['checklist']>[number];

const CARD = 'flex flex-col gap-2 rounded-lg border border-line bg-panel p-4';
const H2 = 'text-sm font-semibold';
const ROLE: Record<string, string> = { plan: 'Plan', build: 'Build', test: 'Test', review: 'Review', fix: 'Fix', install: 'Install' };
const STEP: Record<Row['status'], [string, string]> = {
  done: ['text-green', 'Done'],
  changed: ['text-amber', 'Changed on purpose'],
  partial: ['text-amber', 'Partly done'],
  not_done: ['text-coral', 'Not done'],
  missing: ['text-coral', 'Not mentioned by the reviewer'],
  unverified: ['text-amber', 'Claimed done, not verified'],
};
const STATE_TEXT: Record<string, string> = {
  new: 'New', planning: 'Planning', plan_review: 'Plan review', approved: 'Approved', building: 'Building', reviewing: 'Reviewing',
  fixing: 'Fixing', pr_open: 'PR open', done: 'Done', cancelled: 'Cancelled', stuck: 'Stuck',
};

function duration(startedAt: string, endedAt: string | null, now: number): string {
  const ms = (endedAt ? Date.parse(endedAt) : now) - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

const Unverified = ({ check }: { check: { ok: boolean; reason?: string } }) => (check.ok ? null : <span className="text-coral"> not verified: {check.reason}</span>);

function ProofSection({ taskId, p }: { taskId: number; p: Proof }) {
  const r = p.receipt;
  const s = p.screenshots;
  return (
    <section aria-labelledby="proof-h" className={CARD}>
      <h2 id="proof-h" className={H2}>
        Proof of work{' '}
        {p.commit ? <span className="font-mono text-xs font-normal text-dim">for commit {p.commit.slice(0, 7)}</span> : <span className="text-xs font-normal text-coral">the tests did not run on the pushed commit</span>}
      </h2>
      {!r || !r.command ? (
        <p className="text-sm text-dim">No test_command in the policy, so no tests ran.</p>
      ) : (
        <div className="flex flex-col gap-1 text-sm">
          <p>
            <strong className={r.ok ? 'text-green' : 'text-coral'}>{r.ok ? 'Tests passed' : 'Tests failed'}</strong>:{' '}
            {r.counts ? `${r.counts.passed} passed, ${r.counts.failed} failed${r.counts.skipped ? `, ${r.counts.skipped} skipped` : ''}` : 'counts not recognised'}{' '}
            <span className="text-xs text-dim">
              (<code className="font-mono">{r.command}</code>, {Math.round(r.seconds)}s, exit {r.exitCode})
            </span>
          </p>
          {r.changedTests.names.length > 0 && <p className="text-xs text-dim">New or changed tests: {r.changedTests.names.map((n) => `“${n}”`).join(', ')}</p>}
          {r.changedByTests.length > 0 && <p className="text-xs text-coral">The test run changed: {r.changedByTests.join(', ')}</p>}
        </div>
      )}
      <h3 className="mt-2 text-xs font-semibold">Plan checklist</h3>
      {!p.hasSteps ? (
        <p className="text-sm text-dim">This task’s plan has no step list.</p>
      ) : !p.checklist ? (
        <p className="text-sm text-coral">Checklist missing: the reviewer did not give a usable checklist.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-left text-xs text-dim">
              <tr>
                <th scope="col" className="py-1 font-medium">Step</th>
                <th scope="col" className="py-1 font-medium">Status</th>
                <th scope="col" className="py-1 font-medium">Where</th>
                <th scope="col" className="py-1 font-medium">Shown by</th>
              </tr>
            </thead>
            <tbody>
              {p.checklist.map((c) => (
                <tr key={c.step} className="border-t border-line align-top">
                  <td className="py-1.5 pr-3">
                    {c.step}. {c.text}
                    {c.reason && <span className="block text-xs text-dim">{c.reason}</span>}
                  </td>
                  <td className={`whitespace-nowrap py-1.5 pr-3 text-xs ${STEP[c.status][0]}`}>{STEP[c.status][1]}</td>
                  <td className="py-1.5 pr-3 font-mono text-xs">
                    {c.where.length
                      ? c.where.map((w, i) => (
                          <span key={i} className="block">
                            {w.file}:{w.lines[0]}-{w.lines[1]}
                            <Unverified check={w.check} />
                          </span>
                        ))
                      : '—'}
                  </td>
                  <td className="py-1.5 text-xs">
                    {c.tests.length
                      ? c.tests.map((t, i) => (
                          <span key={i} className="block">
                            “{t.name}”
                            <Unverified check={t.check} />
                          </span>
                        ))
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {p.deviations.length > 0 && (
        <>
          <h3 className="mt-2 text-xs font-semibold">Changed from the plan on purpose</h3>
          <ul className="list-disc pl-4 text-sm">
            {p.deviations.map((d) => (
              <li key={d.step}>
                Step {d.step}: {d.reason}
              </li>
            ))}
          </ul>
        </>
      )}
      {s && (
        <>
          <h3 className="mt-2 text-xs font-semibold">Screenshots</h3>
          {'error' in s ? (
            <p className="text-sm text-coral">Screenshots could not be taken: {s.error}</p>
          ) : (
            <div className="flex flex-wrap gap-3">
              {s.shots.map((x) => {
                const file = x.path.split('/').pop() ?? '';
                return (
                  <figure key={x.path} className="flex flex-col gap-1">
                    <img
                      src={`/api/tasks/${taskId}/proof/${encodeURIComponent(file)}`}
                      alt={`${x.side} ${x.page} at ${x.width}px`}
                      loading="lazy"
                      width={x.width > 600 ? 320 : 160}
                      className="rounded border border-line"
                    />
                    <figcaption className="text-xs text-dim">
                      {x.side} <code className="font-mono">{x.page}</code> {x.width}px
                    </figcaption>
                  </figure>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function TaskPage() {
  const route = useRoute();
  const id = route?.kind === 'task' ? route.task : null;
  const now = useNow(5_000);
  const { data, error } = useApi<TaskDetail>(id ? `/api/tasks/${id}` : null, { task: id ?? undefined, runs: true });

  if (!route) return <State kind="loading" />;
  if (error && !data) {
    return /not found|no such/i.test(error) ? (
      <State kind="empty" text={`No task #${id}.`}>
        <Link href="/tasks" className="mt-2 block text-teal underline underline-offset-2">
          Back to tasks
        </Link>
      </State>
    ) : (
      <State kind="error" text={error} />
    );
  }
  if (!data) return <State kind="loading" text="Loading the task…" />;

  const t = data.task;
  const p = encodeURIComponent(t.project);
  const need = data.need;
  const linear = safeHttp(t.linearUrl);
  const prLink = safeHttp(t.prUrl);
  const cost = data.runs.reduce((a, r) => a + (r.usage?.costUsd ?? 0), 0);
  const stale = t.plan && t.planBodyHash && t.planBodyHash !== t.bodyHash;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <nav aria-label="Breadcrumb" className="text-xs text-dim">
        <Link href={`/p/${p}/tasks`} className="hover:text-ink">
          Tasks
        </Link>{' '}
        / #{t.id}
      </nav>
      <div>
        <h1 className="text-xl font-semibold">
          <span className="font-mono text-dim">#{t.id}</span> {t.title}
        </h1>
        <p className="text-sm text-dim">
          <strong className="font-medium text-ink">{STATE_TEXT[t.state] ?? t.state}</strong> · {t.project}
          {t.linearKey && (
            <>
              {' · '}
              {linear ? (
                <a href={linear} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                  {t.linearKey}
                </a>
              ) : (
                t.linearKey
              )}
            </>
          )}
          {t.prNumber && (
            <>
              {' · '}
              <Link href={`/p/${p}/prs/${t.prNumber}`} className="underline underline-offset-2">
                PR #{t.prNumber}
              </Link>
              {prLink && (
                <>
                  {' '}
                  (
                  <a href={prLink} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                    GitHub
                  </a>
                  )
                </>
              )}
            </>
          )}{' '}
          · created {ago(t.createdAt, now)}
        </p>
      </div>

      {t.state === 'stuck' && t.stuckReason && <p className="rounded-md border border-coral/40 bg-coral/10 px-3 py-2 text-sm">{t.stuckReason}</p>}

      <section aria-labelledby="act-h" className={CARD}>
        <h2 id="act-h" className={H2}>
          What you can do
        </h2>
        {t.state === 'plan_review' && (
          <p className="text-sm">
            {need === null ? (
              'Anyone may approve: no approval rule in the policy matches these files.'
            ) : Array.isArray(need) ? (
              `Needs approval from: ${need.join(', ')}.`
            ) : (
              <span className="text-coral">Could not read the policy, so nobody can approve yet: {need.error.replace(/:\s*\{.*$/s, '').slice(0, 200)}</span>
            )}
          </p>
        )}
        <TaskActions detail={data} />
      </section>

      <section aria-labelledby="req-h" className={CARD}>
        <h2 id="req-h" className={H2}>
          Request
        </h2>
        <p className="whitespace-pre-wrap text-sm">{t.body.trim() || '(no description)'}</p>
        {t.reviseNotes && t.state !== 'plan_review' && <p className="text-xs text-dim">Last change request: {t.reviseNotes}</p>}
      </section>

      {t.plan ? (
        <section aria-labelledby="plan-h" className={CARD}>
          <h2 id="plan-h" className={H2}>
            Plan
          </h2>
          {t.approvedBy && (
            <p className="text-xs text-dim">
              Plan approved by {t.approvedBy} on the {t.approvedVia ?? ''}
              {t.approvedVia === 'linear' ? ' issue' : ''}.
            </p>
          )}
          {stale && <p className="text-xs text-amber">The request changed after this plan was written. The factory writes a new plan before building.</p>}
          <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap rounded-md border border-line bg-bg p-3 font-mono text-xs">{t.plan}</pre>
          {t.planFiles.length > 0 && (
            <p className="text-xs text-dim">
              Files it expects to touch: <span className="font-mono">{t.planFiles.join(', ')}</span>
            </p>
          )}
        </section>
      ) : (
        (t.state === 'planning' || t.state === 'new') && <p className="text-sm text-dim">Writing the plan. This page updates on its own.</p>
      )}

      {data.decision ? (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          The gate says <SignalBadge signal={verdictSignal(data.decision.verdict)} label={VERDICT_LABELS[data.decision.verdict as keyof typeof VERDICT_LABELS] ?? data.decision.verdict} /> for this PR.
          <Link href={`/p/${p}/prs/${data.decision.prNumber}`} className="text-teal underline underline-offset-2">
            See why
          </Link>
        </p>
      ) : (
        t.prNumber && <p className="text-sm text-dim">The gate has not judged this PR yet.</p>
      )}

      {data.proof && <ProofSection taskId={t.id} p={data.proof} />}

      {t.findings.length > 0 && (
        <section aria-labelledby="fi-h" className={CARD}>
          <h2 id="fi-h" className={H2}>
            Review findings <span className="text-xs font-normal text-dim">after {plural(t.fixRounds, 'fix round')}</span>
          </h2>
          <ul className="flex flex-col gap-1 text-sm">
            {t.findings.map((f, i) => (
              <li key={i}>
                <strong className={f.severity === 'blocking' ? 'text-coral' : 'text-amber'}>{f.severity}</strong>
                {f.file && <code className="ml-1 font-mono text-xs">{f.file}</code>} {f.message.split('\n')[0]}
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.runs.length > 0 && (
        <section aria-labelledby="runs-h" className={CARD}>
          <h2 id="runs-h" className={H2}>
            Agent runs
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-left text-xs text-dim">
                <tr>
                  <th scope="col" className="py-1 font-medium">Step</th>
                  <th scope="col" className="py-1 font-medium">Ran with</th>
                  <th scope="col" className="py-1 font-medium">Started</th>
                  <th scope="col" className="py-1 font-medium">Took</th>
                  <th scope="col" className="py-1 font-medium">Result</th>
                  <th scope="col" className="py-1 text-right font-medium">Cost</th>
                </tr>
              </thead>
              <tbody>
                {data.runs.map((r) => (
                  <tr key={r.id} className="border-t border-line align-top">
                    <td className="py-1.5">{ROLE[r.role] ?? r.role}</td>
                    <td className="py-1.5 text-xs text-dim">{r.runner}</td>
                    <td className="py-1.5 text-xs text-dim">{ago(r.startedAt, now)}</td>
                    <td className="py-1.5 font-mono text-xs">{duration(r.startedAt, r.endedAt, now)}</td>
                    <td className="py-1.5 text-xs">
                      {!r.endedAt ? (
                        <span className="text-teal">Running</span>
                      ) : r.ok ? (
                        <span className="text-green">OK</span>
                      ) : (
                        <>
                          <span className="text-coral">Failed</span> <span className="text-dim">{r.summary.slice(0, 140)}</span>
                        </>
                      )}
                    </td>
                    <td className="py-1.5 text-right font-mono text-xs">{r.usage?.costUsd !== undefined ? usd(r.usage.costUsd) : <span className="text-dim">n/a</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {cost > 0 && <p className="text-xs text-dim">Reported cost so far: {usd(cost)}. Subscription runs may not report cost.</p>}
        </section>
      )}

      {data.events.length > 0 && (
        <details className={CARD}>
          <summary className={`${H2} cursor-pointer`}>History ({data.events.length})</summary>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {data.events.map((e) => (
              <li key={e.seq} className="flex gap-3">
                <span className="w-20 shrink-0 text-xs text-dim">{ago(e.ts, now)}</span>
                <span>{e.text}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
