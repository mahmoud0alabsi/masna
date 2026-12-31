'use client';

import { planLayout, questionItems } from '../lib/plan';
import { useEffect, useState, type ReactNode } from 'react';
import type { TaskDetail } from '@api/types.ts';
import { postAction } from '../lib/api';
import { retryLabel } from '../lib/taskHead';
import { ACTION_BUSY, ACTION_LABELS, actionMark, taskActions, type TaskAction } from '../lib/tasks';
import { ConfirmDialog } from './ConfirmDialog';
import { useSession } from './LiveProvider';
import { Spinner } from './LoadingLine';
import { SaveLabel } from './Saving';
import { Ellipsis } from 'lucide-react';
import { Button } from './ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu';

/** Left to right: the way out, the way back, then the one main button. */
const ORDER: TaskAction[] = ['cancel', 'back-to-plan', 'pause', 'accept', 'revise', 'tests-revise', 'approve', 'tests-approve', 'retry', 'resume'];
const MAIN = new Set<TaskAction>(['approve', 'tests-approve', 'retry', 'resume']);

/**
 * The buttons a task offers, as a row for the action bar: cancel as plain text, sending back as an
 * outline, the next step as the main button. Actions named in `menu` sit in a small menu instead;
 * those in `narrowMenu` do so only where the row is narrow (it goes by the width of the container
 * around it, which the action bar is). Revise notes open above the row, cancel asks first,
 * and the server's answer shows inline. It sits in a wrapping flex row; `children` come last, for
 * a main button that is not the task's own (approving the pull request).
 */
export function TaskActions({ detail, only, size, menu, narrowMenu, quietRetry, children }: { detail: TaskDetail; /** Show just these (the Now tab shows Cancel alone). */ only?: TaskAction[]; size?: 'sm'; /** These go in a "More" menu before the buttons, out of the way of the main one. */ menu?: TaskAction[]; /** These are buttons where there is room and go in the menu where there is not. Not together with `menu`. */ narrowMenu?: TaskAction[]; /** Retry is not the main button: one of `children` is (a hint for the agents). */ quietRetry?: boolean; children?: ReactNode }) {
  const { session } = useSession();
  const [notes, setNotes] = useState('');
  const [revising, setRevising] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmAccept, setConfirmAccept] = useState(false);
  const [confirmBack, setConfirmBack] = useState(false);
  const [keepStatus, setKeepStatus] = useState(false);
  // The action on its way, and the task as it was when pressed: it is over once the page shows otherwise.
  const [pending, setPending] = useState<{ action: TaskAction; mark: string } | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const mark = actionMark(detail.task);
  const busy = pending !== null && pending.mark === mark;
  useEffect(() => {
    if (!pending) return;
    // Should nothing about the task change, the buttons come back rather than spin for good.
    const t = setTimeout(() => setPending(null), pending.mark === mark ? 20_000 : 0);
    return () => clearTimeout(t);
  }, [pending, mark]);
  if (!session) return <>{children}</>;

  const t = detail.task;
  let actions = taskActions(t, session.can);
  // A plan this viewer may not approve keeps only the way out; the bar's line says why.
  if (t.state === 'plan_review' && !detail.canApproveHere) actions = actions.filter((a) => a !== 'approve' && a !== 'revise');
  if (detail.asks?.accept) actions = actions.filter((a) => a !== 'accept');
  if (only) actions = actions.filter((a) => only.includes(a));
  actions = [...actions].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));

  // The notes box serves both kinds of "send it back": the plan's and the tests'.
  const asksNotes = (a: TaskAction) => a === 'revise' || a === 'tests-revise';
  const sendBack: TaskAction = t.state === 'test_review' ? 'tests-revise' : 'revise';

  const inMenu = menu ?? narrowMenu ?? [];
  // Approving a plan with open questions takes what it assumes for each.
  const defaults = t.state === 'plan_review' && t.plan ? planLayout(t.plan).questions.reduce((n, x) => n + questionItems(x.body).length, 0) : 0;

  /** Ending a task and readying its pull request ask first. */
  const press = (a: TaskAction) => (a === 'cancel' ? setConfirmCancel(true) : a === 'accept' ? setConfirmAccept(true) : a === 'back-to-plan' ? setConfirmBack(true) : void run(a));

  const run = async (a: TaskAction) => {
    setPending({ action: a, mark });
    setRefused(null);
    const r = await postAction(`/api/tasks/${t.id}/${a}`, { planHash: t.planHash ?? '', notes, keepStatus }, session.csrf);
    if (!r.ok) {
      setPending(null);
      setRefused([r.title, r.error].filter(Boolean).join(': ') || 'Masna refused.');
    }
    if (r.ok) {
      setRevising(false);
      setNotes('');
    }
  };

  return (
    <>
      {revising && (
        <form
          className="order-first flex basis-full flex-col gap-2 pb-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (notes.trim()) void run(sendBack);
          }}
        >
          <label htmlFor={`notes-${t.id}`} className="text-xs text-dim">
            {sendBack === 'tests-revise' ? 'What should change in the tests?' : 'What should change in the plan?'}
          </label>
          <textarea id={`notes-${t.id}`} value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} autoFocus className="rounded-md bg-panel px-2.5 py-2 text-[13px] ring-1 ring-line-2 ring-inset" />
          <Button type="submit" variant="outline" disabled={busy || !notes.trim()} className="self-end">
            <SaveLabel busy={busy && pending!.action === sendBack} busyText="Sending back…" idle="Send back for changes" />
          </Button>
        </form>
      )}
      {refused && (
        <p role="alert" className="order-first basis-full text-xs break-words text-bad">
          {refused}
        </p>
      )}
      {actions.some((a) => inMenu.includes(a)) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon" aria-label="More actions" title="More actions" disabled={busy} className={narrowMenu && !menu ? '@[540px]:hidden' : undefined}>
              {busy && menu?.includes(pending!.action) ? <Spinner className="size-4" /> : <Ellipsis aria-hidden />}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top">
            {actions
              .filter((a) => inMenu.includes(a))
              .map((a) => (
                <DropdownMenuItem key={a} onSelect={() => press(a)} className={a === 'cancel' ? 'text-bad focus:text-bad' : undefined}>
                  {ACTION_LABELS[a]}
                </DropdownMenuItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {actions.filter((a) => !menu?.includes(a)).map((a) => (
        <Button
          key={a}
          type="button"
          variant={MAIN.has(a) && !(a === 'retry' && quietRetry) ? 'default' : a === 'cancel' ? 'ghost' : 'outline'}
          size={size}
          disabled={busy}
          onClick={() => (asksNotes(a) ? setRevising((v) => !v) : press(a))}
          aria-expanded={asksNotes(a) ? revising : undefined}
          className={`${a === 'cancel' ? 'text-bad hover:bg-bad-bg hover:text-bad' : ''} ${narrowMenu?.includes(a) ? 'hidden @[540px]:inline-flex' : ''}`}
        >
          <SaveLabel busy={busy && pending!.action === a} busyText={ACTION_BUSY[a]} idle={a === 'retry' ? retryLabel(t, detail.asks?.moreRounds) : a === 'approve' && defaults ? `Approve with ${defaults} default${defaults === 1 ? '' : 's'}` : ACTION_LABELS[a]} />
        </Button>
      ))}
      {children}
      <ConfirmDialog
        open={confirmAccept}
        title={`Accept task #${t.num} as it is?`}
        body="Masna marks its pull request ready and lists on it what is still open. No agent runs, and you merge it yourself."
        confirmLabel="Accept and finish"
        onCancel={() => setConfirmAccept(false)}
        onConfirm={() => {
          setConfirmAccept(false);
          void run('accept');
        }}
      />
      <ConfirmDialog
        open={confirmBack}
        title={`Take task #${t.num} back to its plan?`}
        body="Masna stops its running agent and drops what was built. You can then approve the plan again or ask for changes."
        confirmLabel="Back to plan"
        onCancel={() => setConfirmBack(false)}
        onConfirm={() => {
          setConfirmBack(false);
          void run('back-to-plan');
        }}
      />
      <ConfirmDialog
        open={confirmCancel}
        title={`Cancel task #${t.num}?`}
        body={
          <>
            <p>Masna stops its running agent and works on it no more. Any open pull request stays open.</p>
            {(t.linearKey || t.linearId) && (
              <label className="mt-2 flex items-center gap-2">
                <input type="checkbox" checked={keepStatus} onChange={(e) => setKeepStatus(e.target.checked)} />
                {t.source === 'github' || t.linearId?.startsWith('PVTI_') ? 'Leave the card in its current column' : `Leave ${t.linearKey} in its current Linear status`}
              </label>
            )}
          </>
        }
        confirmLabel="Cancel task"
        danger
        onCancel={() => setConfirmCancel(false)}
        onConfirm={() => {
          setConfirmCancel(false);
          void run('cancel');
        }}
      />
    </>
  );
}
