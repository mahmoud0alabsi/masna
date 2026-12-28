'use client';

// The task while an agent works on it: what the agent is doing, step by step as it happens, beside
// the agent's own list of what it has left and a note on when the person is asked next. The steps
// come from the run's feed (lib/watch.ts); which of them to show is decided in lib/nowFeed.ts.

import { Eye } from 'lucide-react';
import type { TaskDetail } from '@api/types.ts';
import { feedLines, feedClock, todoProgress } from '../../lib/nowFeed';
import type { FoldedRun } from '../../lib/watch';
import { TaskActions } from '../TaskActions';
import { Button } from '../ui/button';

type Run = TaskDetail['runs'][number];

const BLK = 'rounded-xl bg-sunk px-4 py-3.5 ring-1 ring-line ring-inset';
const H = 'text-[13px] font-[550]';
const ROLE: Record<string, string> = { plan: 'plan', build: 'build', tests: 'tests', review: 'review', challenge: 'challenge', fix: 'fix' };

export function NowTab({ detail, run, feed, running, onWatch }: {
  detail: TaskDetail;
  /** The agent run that can be followed, when there is one. */
  run: Run | null;
  feed: FoldedRun;
  /** The run going on now, agent or check, when `run` cannot be followed. */
  running: Run | null;
  onWatch(run: number): void;
}) {
  const lines = run ? feedLines(feed, run.startedAt) : [];
  const todo = todoProgress(feed.todo);
  const who = run ? `the ${ROLE[run.role] ?? run.role} agent` : running ? (running.runner === 'opencode' ? `the ${ROLE[running.role] ?? running.role} agent` : 'Masna') : 'the agent';
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(260px,1fr)]">
      <section aria-labelledby="now-h" className={BLK}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h3 id="now-h" className={H}>
            What {who} is doing
          </h3>
          <span className="inline-flex items-center gap-3 text-xs text-dim">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-full bg-agent shadow-[0_0_0_3px_var(--agent-bg)] sf-pulse" />
              live
            </span>
            {run && (
              <Button type="button" variant="outline" size="sm" onClick={() => onWatch(run.id)}>
                <Eye aria-hidden className="size-3.5" />
                Watch the agent
              </Button>
            )}
          </span>
        </div>
        {lines.length > 0 ? (
          <ol className="flex flex-col text-[13px]">
            {lines.map((l, i) => (
              <li key={i} className={`relative border-t border-line py-[7px] pl-[104px] [overflow-wrap:anywhere] ${l.kind === 'note' ? 'text-dim' : ''} ${l.current ? 'font-medium' : ''}`}>
                <time className="absolute top-[9px] left-0 font-mono text-xs font-normal text-faint">{feedClock(l.atMs)}</time>
                <span className={`absolute top-[9px] left-[52px] font-mono text-[11.5px] font-normal ${l.kind === 'error' ? 'text-bad' : 'text-agent'}`}>{l.kind}</span>
                {l.text}
                {l.added !== undefined && l.added > 0 && <span className="text-ok"> +{l.added}</span>}
                {l.removed !== undefined && l.removed > 0 && <span className="text-bad"> −{l.removed}</span>}
                {l.current && <span aria-hidden className="ml-1.5 inline-block h-3.5 w-[7px] rounded-[1px] bg-masna align-[-2px] motion-safe:animate-pulse" />}
              </li>
            ))}
          </ol>
        ) : (
          <p className="border-t border-line py-2.5 text-[13px] text-dim">
            {run
              ? 'Waiting for its first step.'
              : running?.runner === 'opencode'
                ? 'OpenCode runs cannot be followed step by step yet. The result shows in the timeline when the run ends.'
                : running
                  ? 'A check is running. Its result shows in the timeline when it ends.'
                  : 'Starting.'}
          </p>
        )}
      </section>
      <aside className="flex flex-col gap-4">
        {todo && (
          <section aria-labelledby="now-plan-h" className={BLK}>
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <h3 id="now-plan-h" className={H}>
                Plan
              </h3>
              <span className="text-xs text-dim">
                {todo.done} of {todo.items.length}
              </span>
            </div>
            <ol className="flex flex-col gap-[7px] text-[13px]">
              {todo.items.map((it, i) => (
                <li key={i} className={`relative pl-[26px] [overflow-wrap:anywhere] ${it.status === 'done' ? 'text-dim' : it.status === 'doing' ? 'font-medium' : ''}`}>
                  <span
                    aria-hidden
                    className={`absolute top-px left-0 grid size-[18px] place-items-center rounded-full text-[11px] font-normal ${it.status === 'done' ? 'bg-ok-bg text-ok' : it.status === 'doing' ? 'bg-agent text-on-accent' : 'bg-panel text-dim'}`}
                  >
                    {it.status === 'done' ? '✓' : i + 1}
                  </span>
                  <span className="sr-only">{it.status === 'done' ? 'Done: ' : it.status === 'doing' ? 'Now: ' : 'Not yet: '}</span>
                  {it.text}
                </li>
              ))}
            </ol>
          </section>
        )}
        <section aria-labelledby="now-ask-h" className={BLK}>
          <h3 id="now-ask-h" className={`mb-2 ${H}`}>
            You’ll be asked when
          </h3>
          <p className="text-[13px]">
            {detail.task.prNumber
              ? `This round is done and PR #${detail.task.prNumber} has been judged again, if your rules say this change needs you. Until then nothing waits for you.`
              : 'The pull request is open, if your rules say this change needs you. Until then nothing waits for you.'}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <TaskActions detail={detail} only={['pause', 'resume', 'cancel']} size="sm" />
          </div>
        </section>
      </aside>
    </div>
  );
}
