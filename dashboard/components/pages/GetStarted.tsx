'use client';

// The first-run page: what Masna does, what is left before the first task, and the steps in order
// with the next one open. The steps come from the same checks as `masna doctor`; a later visit
// shows the same list with its real state.

import { Check, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { canHideSetup, setupNav } from '../../lib/nav';
import { COMPUTER_SETTINGS, inboxHref } from '../../lib/route';
import { FIRST_TASK, firstTask, openStep, setupAction, setupProgress, setupSteps, setupSummary, type SetupStep } from '../../lib/setup';
import { CheckFix, type Doing } from '../home/setup/CheckFix';
import { StepRow, type StepState } from '../home/setup/StepRow';
import { useSetupLeft } from '../home/setup/useSetupLeft';
import { useSetupReport } from '../home/setup/useSetupReport';
import { useSetupWork } from '../home/setup/useSetupWork';
import { useLive, useSession } from '../LiveProvider';
import { Bone } from '../Skeleton';
import { KBD } from '../TopBar';
import { Button } from '../ui/button';
import { useInbox } from '../useInbox';

const STATE: Record<SetupStep['status'], StepState> = { ok: 'done', fix: 'needs-you', warn: 'optional' };

function Loading() {
  return (
    <div role="status" aria-label="Checking this computer" className="sf-skeleton flex flex-col gap-5">
      <Bone className="h-3.5 w-64" />
      <ul aria-hidden className="flex flex-col gap-4">
        {['w-48', 'w-36', 'w-40', 'w-32', 'w-44'].map((w) => (
          <li key={w} className="flex items-center gap-3.5">
            <span className="size-6 shrink-0 overflow-hidden rounded-full">
              <Bone className="size-6" />
            </span>
            <Bone className={`ml-3 h-3.5 ${w}`} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One segment a step: green when done, amber for the one to do now. */
function Progress({ marks, done, total }: { marks: ('done' | 'next' | 'left')[]; done: number; total: number }) {
  return (
    <div className="flex items-center gap-3">
      <div aria-hidden className="flex h-[3px] max-w-56 flex-1 gap-[3px]">
        {marks.map((m, i) => (
          <span key={i} className={`flex-1 rounded-full ${m === 'done' ? 'bg-ok' : m === 'next' ? 'bg-you' : 'bg-line-2'}`} />
        ))}
      </div>
      <span className="font-mono text-xs text-dim">
        {done} of {total} done
      </span>
    </div>
  );
}

export function GetStarted() {
  const { projects } = useLive();
  const { session } = useSession();
  const work = useSetupWork();
  // Look at the checks again when a build or a sign-in ends.
  const { report, error, busy, check } = useSetupReport(`${work.work?.build?.endedAt ?? ''} ${work.work?.signIn?.status === 'done'}`);
  const ids = projects ? projects.map((p) => p.id).sort() : null;
  const inbox = useInbox(ids && ids.length ? ids : null);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const sidebar = useSetupLeft();

  const intro = (
    <p className="max-w-[60ch] font-display text-lg leading-[1.45] tracking-[-0.02em] text-ink">
      Masna turns a task you write into a reviewed pull request. Agents plan, build and check it in Docker on this computer, and your rules decide what still needs you.
    </p>
  );
  const page = 'mx-auto flex w-full max-w-[720px] flex-col gap-6 pb-10 md:pt-5';

  if (!report || !projects) {
    return (
      <div className={page}>
        <h1 className="sr-only">Get started</h1>
        {intro}
        {error ? (
          <div role="alert" className="flex flex-col items-start gap-2.5 rounded-lg bg-bad-bg px-4 py-3 text-[13px]">
            <p>
              <strong className="font-semibold text-bad">Could not check this computer.</strong> <span className="text-ink">{error}</span>
            </p>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void check(true)}>
              <RefreshCw aria-hidden className={`size-3.5 ${busy ? 'motion-safe:animate-spin' : ''}`} />
              {busy ? 'Checking…' : 'Try again'}
            </Button>
          </div>
        ) : (
          <Loading />
        )}
      </div>
    );
  }

  const steps = setupSteps(report);
  const takers = projects.filter((p) => p.pipeline);
  const hasTask = Boolean(inbox.sources?.some((s) => s.tasks.length > 0));
  const first = firstTask(steps, { hasTask, takesTasks: takers.length > 0 });
  const progress = setupProgress(steps, first);
  // The step that is open, and the one that needs the person now (an optional step never does).
  const opened = openStep(steps, first);
  const next = opened === FIRST_TASK || steps.find((s) => s.key === opened)?.status === 'fix' ? opened : null;
  const isOpen = (key: string) => toggled[key] ?? key === opened;
  const toggle = (key: string) => setToggled((t) => ({ ...t, [key]: !isOpen(key) }));
  const desktop = Boolean(session?.desktop);
  const doing: Doing = { ...work, edit: Boolean(session?.can.config), desktop, onSaved: () => check(false) };
  const newTask = takers.length === 1 ? `/p/${encodeURIComponent(takers[0].id)}/tasks/new` : '/tasks/new';
  const ready = progress.required === 0 && first.state === 'done';
  const marks = [...steps.map((s) => (s.status === 'ok' ? 'done' : s.key === next ? 'next' : 'left')), first.state === 'done' ? 'done' : next === FIRST_TASK ? 'next' : 'left'] as ('done' | 'next' | 'left')[];

  return (
    <div className={page}>
      <h1 className="sr-only">Get started</h1>
      <div className="flex flex-col gap-3.5">
        {intro}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="flex min-w-0 items-center gap-2 text-[13px] text-dim">
            {ready && progress.optional === 0 && <Check aria-hidden className="size-4 shrink-0 text-ok" strokeWidth={2} />}
            {setupSummary(progress, first)}
          </p>
          <div className="flex items-center gap-2">
            {ready && (
              <Button asChild variant={progress.optional ? 'outline' : 'default'}>
                <Link href={inboxHref()}>Open the Inbox</Link>
              </Button>
            )}
            <Button type="button" variant="ghost" disabled={busy} onClick={() => void check(true)}>
              <RefreshCw aria-hidden className={`size-3.5 ${busy ? 'motion-safe:animate-spin' : ''}`} />
              {busy ? 'Checking…' : 'Check again'}
            </Button>
          </div>
        </div>
        <Progress marks={marks} done={progress.done} total={progress.total} />
        {error && (
          <p role="alert" className="text-[13px] text-bad">
            Could not check again: {error}
          </p>
        )}
      </div>

      <ol aria-label="Setup steps" className="flex flex-col">
        {steps.map((s, i) => {
          const done = s.status === 'ok';
          const isNext = s.key === next;
          // One main button a step: the first check that has its own, else the step's link.
          const own = doing.edit ? s.checks.findIndex((c) => setupAction(c) !== null) : -1;
          // Where the step is done on another page, its link: with the first thing left when that has no button of its own.
          const link = s.href && !(doing.edit && s.key === 'approver') && (
            <div>
              <Button asChild variant={isNext && own < 0 ? 'default' : 'outline'}>
                <Link href={s.href}>{s.action}</Link>
              </Button>
            </div>
          );
          return (
            <StepRow key={s.key} n={i + 1} title={s.title} state={STATE[s.status]} next={isNext} last={false} open={isOpen(s.key)} onToggle={() => toggle(s.key)}>
              <p className="text-dim">{s.about}</p>
              {done ? (
                s.passed.length > 0 && (
                  <ul className="flex flex-col gap-1 text-dim">
                    {s.passed.map((line) => (
                      <li key={line} className="flex items-start gap-2">
                        <Check aria-hidden className="mt-[3px] size-3.5 shrink-0 text-ok" strokeWidth={2} />
                        <span className="min-w-0 [overflow-wrap:anywhere]">{line}</span>
                      </li>
                    ))}
                  </ul>
                )
              ) : (
                <>
                  {s.checks.length > 0 && (
                    <ul className="flex flex-col gap-3.5">
                      {s.checks.map((c, at) => (
                        <CheckFix key={`${c.project}:${c.id}:${c.line}`} check={c} doing={doing} main={isNext && at === own} link={at === 0 && own < 0 ? link : undefined} />
                      ))}
                    </ul>
                  )}
                  {(own >= 0 || s.checks.length === 0) && link}
                </>
              )}
            </StepRow>
          );
        })}
        <StepRow
          n={steps.length + 1}
          title={first.state === 'done' ? 'Start a task' : 'Start your first task'}
          state={first.state}
          next={next === FIRST_TASK}
          last
          open={first.state !== 'later' && isOpen(FIRST_TASK)}
          onToggle={() => toggle(FIRST_TASK)}
          note={first.why}
        >
          {first.state === 'later' ? null : (
            <>
              <p className="text-dim">
                {first.state === 'done'
                  ? 'You have started tasks here already. What waits for you is in the Inbox.'
                  : 'Write what you want changed. Agents plan it, build it, test it and review it, and you get a pull request to check.'}
              </p>
              {takers.length > 0 && session?.can.tasks !== false && (
                <div className="flex items-center gap-2.5">
                  <Button asChild variant={next === FIRST_TASK ? 'default' : 'outline'}>
                    <Link href={newTask}>New task</Link>
                  </Button>
                  <span className="hidden items-center gap-1.5 text-xs text-faint md:flex">
                    or press <kbd className={KBD}>N</kbd> on any page
                  </span>
                </div>
              )}
            </>
          )}
        </StepRow>
      </ol>

      {/* Optional steps may be left for good, so the sidebar's item can be put away; it returns when a task cannot run. */}
      {canHideSetup(sidebar.left) && (
        <p className="text-xs text-dim">
          {setupNav(sidebar.left, sidebar.hidden) ? (
            <>
              The steps that are left are optional.{' '}
              <button type="button" onClick={sidebar.hide} className="sf-tap text-ink underline decoration-line-2 underline-offset-2 hover:decoration-ink">
                Hide Get started from the sidebar
              </button>
            </>
          ) : (
            <>
              Get started is hidden from the sidebar. It stays in{' '}
              <Link href={COMPUTER_SETTINGS} className="sf-tap underline decoration-line-2 underline-offset-2 hover:text-ink">
                Settings
              </Link>{' '}
              and in search.{' '}
              <button type="button" onClick={sidebar.show} className="sf-tap text-ink underline decoration-line-2 underline-offset-2 hover:decoration-ink">
                Show it again
              </button>
            </>
          )}
        </p>
      )}
      {!desktop && (
        <p className="text-xs text-dim">
          Prefer a terminal? <code className="code text-ink">masna setup</code> walks you through the same steps, and <code className="code text-ink">masna doctor</code> lists them.
        </p>
      )}
    </div>
  );
}
