'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { AgentNow, AgentRole, CanvasItem, OrchestrationView, PrDetail, TaskDetail } from '@api/types.ts';
import { postAction } from '../lib/api';
import { ago, elapsed } from '../lib/format';
import { groupFeed } from '../lib/feed';
import { prUrl, safeHttp, VERDICT_LABELS, verdictSignal } from '../lib/words';
import { kindLabel } from './Canvas';
import { useSession } from './LiveProvider';
import { SIGNAL_BG, SIGNAL_TEXT, SignalBadge } from './SignalBadge';
import { State } from './State';
import { TaskActions } from './TaskActions';
import { useApi } from './useApi';
import { useNow } from './useNow';
import { WatchBlock } from './WatchBlock';

const STEP_ORDER: AgentRole[] = ['plan', 'build', 'test', 'review', 'fix'];
const p = (project: string) => `/p/${encodeURIComponent(project)}`;

function StepDots({ agent }: { agent: AgentNow }) {
  const byRole = new Map(agent.steps.map((s) => [s.role, s.ok]));
  const extra = agent.steps.map((s) => s.role).filter((r) => !STEP_ORDER.includes(r));
  const roles = [...STEP_ORDER, ...extra.filter((r, i) => extra.indexOf(r) === i)];
  return (
    <ol className="flex items-center gap-1" aria-label="Steps">
      {roles.map((r) => {
        const has = byRole.has(r);
        const ok = byRole.get(r);
        const current = r === agent.role;
        const cls = current ? 'bg-st-working sf-pulse' : !has ? 'bg-line' : ok === false ? 'bg-st-stuck' : ok ? 'bg-st-done' : 'bg-st-working';
        const state = current ? 'in progress' : !has ? 'not reached' : ok === false ? 'failed' : ok ? 'done' : 'in progress';
        return (
          <li key={r} title={`${r}: ${state}`} className="flex items-center gap-1">
            <span className={`inline-block h-2 w-2 rounded-full ${cls}`} aria-hidden />
            <span className="sr-only">
              {r}: {state}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Agents({ agents, project, onSelect }: { agents: AgentNow[]; project: string; onSelect(id: string): void }) {
  const now = useNow(1000);
  return (
    <section aria-labelledby="agents-h" className="flex flex-col gap-2">
      <h2 id="agents-h" className="text-sm font-semibold">
        Agents at work
      </h2>
      {agents.length === 0 ? (
        <p className="text-sm text-dim">No agent is running.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {agents.map((a) => (
            <li key={`${a.task}-${a.startedAt}`} className="rounded-md border border-line bg-bg/50 px-3 py-2">
              <div className="flex items-center justify-between gap-2 text-xs text-dim">
                <span className="mono">{a.runner}</span>
                <span className="mono text-st-working">{elapsed(a.startedAt, now)}</span>
              </div>
              <button type="button" onClick={() => onSelect(`task:${a.task}`)} className="mt-0.5 block text-left text-sm font-medium hover:underline">
                {a.title}
              </button>
              <div className="mt-1.5 flex items-center justify-between text-xs text-dim">
                <span>{a.role}</span>
                <StepDots agent={a} />
              </div>
              <Link href={`${p(project)}/tasks/${a.task}`} className="sr-only">
                Open task {a.task}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Feed({ view, onSelect }: { view: OrchestrationView; onSelect(id: string): void }) {
  const now = useNow(15_000);
  return (
    <section aria-labelledby="feed-h" className="flex flex-col gap-2">
      <h2 id="feed-h" className="text-sm font-semibold">
        Just now
      </h2>
      {view.feed.length === 0 ? (
        <p className="text-sm text-dim">Nothing has happened yet.</p>
      ) : (
        <ol className="flex flex-col">
          {groupFeed(view.feed, 10 * 60_000).map((e) => {
            const prs = e.prs;
            const pr = prs[0];
            const target = e.count === 1 ? (pr ? `pr:${pr}` : e.task ? `task:${e.task}` : null) : null;
            const onCanvas = target && view.items.some((i) => i.id === target);
            return (
              <li key={e.key} className="flex gap-2 border-t border-line py-1.5 text-xs first:border-t-0">
                <span className={`mt-1.5 inline-block h-1.5 w-1.5 shrink-0 rounded-full ${SIGNAL_BG[e.signal]}`} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-ink">
                    {e.count > 1 ? (
                      e.link ? (
                        <Link href={`${p(view.project)}/prs?filter=${e.link}`} className="hover:underline">
                          {e.text}
                        </Link>
                      ) : (
                        e.text
                      )
                    ) : onCanvas ? (
                      <button type="button" onClick={() => onSelect(target)} className="text-left hover:underline">
                        {e.text}
                      </button>
                    ) : pr ? (
                      <Link href={`${p(view.project)}/prs/${pr}`} className="hover:underline">
                        {e.text}
                      </Link>
                    ) : e.task ? (
                      <Link href={`${p(view.project)}/tasks/${e.task}`} className="hover:underline">
                        {e.text}
                      </Link>
                    ) : (
                      e.text
                    )}
                  </p>
                  <p className="text-dim">
                    <span className="mono">{ago(e.ts, now)}</span>
                    {e.count > 1 ? (
                      <>
                        {' · '}
                        {prs.slice(0, 3).map((n, i) => (
                          <span key={n}>
                            {i > 0 && ', '}
                            <Link href={`${p(view.project)}/prs/${n}`} className="mono underline underline-offset-2 hover:text-ink">
                              #{n}
                            </Link>
                          </span>
                        ))}
                        {prs.length > 3 && <span className="mono">{` +${prs.length - 3}`}</span>}
                      </>
                    ) : pr ? (
                      <span className="mono">{` · PR #${pr}`}</span>
                    ) : e.task ? (
                      <span className="mono">{` · task #${e.task}`}</span>
                    ) : (
                      ''
                    )}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function TaskSelected({ project, task }: { project: string; task: number }) {
  const { data, error } = useApi<TaskDetail>(`/api/tasks/${task}`, { task, runs: true });
  if (error) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" />;
  const t = data.task;
  const planLines = (t.plan ?? '').split('\n');
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">
        <span className="text-dim">State: </span>
        <span className="font-medium">{t.state.replace('_', ' ')}</span>
      </p>
      {t.stuckReason && <p className="rounded-md border border-st-stuck/40 bg-st-stuck/10 px-3 py-2 text-xs">{t.stuckReason}</p>}
      {t.plan && (
        <details open={t.state === 'plan_review'} className="rounded-md border border-line">
          <summary className="cursor-pointer px-3 py-1.5 text-xs text-dim">Plan{t.planFiles.length ? ` · ${t.planFiles.length} files` : ''}</summary>
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap border-t border-line px-3 py-2 mono text-[11px] leading-relaxed">
            {planLines.slice(0, 40).join('\n')}
            {planLines.length > 40 ? `\n… ${planLines.length - 40} more lines on the task page` : ''}
          </pre>
          {t.planFiles.length > 0 && (
            <ul className="border-t border-line px-3 py-2 mono text-[11px] text-dim">
              {t.planFiles.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          )}
        </details>
      )}
      <TaskActions detail={data} />
      <Link href={`${p(project)}/tasks/${task}`} className="text-sm underline underline-offset-2 hover:text-ink">
        Open task page
      </Link>
    </div>
  );
}

function PrSelected({ project, pr, watchOnly }: { project: string; pr: number; watchOnly?: boolean }) {
  const { session } = useSession();
  const { data, error } = useApi<PrDetail>(`/api/projects/${encodeURIComponent(project)}/prs/${pr}`, { project, pr, jobs: true });
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  if (error) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" />;
  const d = data.history[0];
  const gh = safeHttp(d?.url) ?? prUrl(data.repo, pr);
  const recheck = async () => {
    if (!session) return;
    const r = await postAction(`/api/projects/${encodeURIComponent(project)}/prs/${pr}/recheck`, {}, session.csrf);
    setNote({ ok: r.ok, text: r.ok ? 'Re-check queued.' : (r.error ?? 'The factory refused.') });
  };
  return (
    <div className="flex flex-col gap-3">
      {!watchOnly && d && (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <SignalBadge signal={verdictSignal(d.verdict)} label={VERDICT_LABELS[d.verdict as keyof typeof VERDICT_LABELS] ?? d.verdict} />
            <span className="text-xs text-dim">{d.finalTier} risk</span>
          </div>
          {d.reasons.length > 0 && (
            <ul className="list-disc pl-4 text-xs text-ink">
              {d.reasons.slice(0, 5).map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
        </>
      )}
      {data.watch && (
        <div className="rounded-md border border-line px-3 py-2">
          <h3 className="mb-1 text-xs font-semibold">After the merge</h3>
          <WatchBlock watch={data.watch} repo={data.repo} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {!watchOnly && session?.can.recheck && (
          <button type="button" disabled={data.inFlight} onClick={recheck} className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise disabled:opacity-50">
            {data.inFlight ? 'Checking…' : 'Re-check'}
          </button>
        )}
        {gh && (
          <a href={gh} target="_blank" rel="noreferrer" className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise">
            Open on GitHub
          </a>
        )}
      </div>
      {note && <p className={`text-xs ${note.ok ? 'text-dim' : 'text-st-stuck'}`}>{note.text}</p>}
      <Link href={`${p(project)}/prs/${pr}`} className="text-sm underline underline-offset-2 hover:text-ink">
        Open PR page
      </Link>
    </div>
  );
}

/** The control rail: agents and the feed by default, one item's details and actions when a box is selected. */
export function Rail({ view, selected, onSelect, onClose }: { view: OrchestrationView; selected: CanvasItem | null; onSelect(id: string): void; onClose(): void }) {
  if (selected) {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="mono text-xs text-dim">{kindLabel(selected)}</p>
            <h2 className="text-base font-semibold leading-snug">{selected.title}</h2>
            <p className={`mt-0.5 text-xs ${SIGNAL_TEXT[selected.signal]}`}>{selected.subtitle}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close details" className="rounded-md px-2 py-1 text-dim hover:bg-raise hover:text-ink">
            ✕
          </button>
        </div>
        {selected.kind === 'task' && selected.task !== undefined && <TaskSelected project={view.project} task={selected.task} />}
        {selected.kind === 'pr' && selected.pr !== undefined && <PrSelected key={`pr:${view.project}:${selected.pr}`} project={view.project} pr={selected.pr} />}
        {selected.kind === 'watch' && selected.pr !== undefined && <PrSelected key={`watch:${view.project}:${selected.pr}`} project={view.project} pr={selected.pr} watchOnly />}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      <Agents agents={view.agents} project={view.project} onSelect={onSelect} />
      <Feed view={view} onSelect={onSelect} />
    </div>
  );
}
