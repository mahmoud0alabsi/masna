'use client';

import { useState, type ReactNode } from 'react';
import type { TaskDetail } from '@api/types.ts';
import { postAction } from '../lib/api';
import { retryLabel } from '../lib/taskHead';
import { ACTION_LABELS, taskActions, type TaskAction } from '../lib/tasks';
import { ConfirmDialog } from './ConfirmDialog';
import { useSession } from './LiveProvider';
import { Ellipsis } from 'lucide-react';
import { Button } from './ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu';

/** Left to right: the way out, the way back, then the one main button. */
const ORDER: TaskAction[] = ['cancel', 'pause', 'accept', 'revise', 'tests-revise', 'approve', 'tests-approve', 'retry', 'resume'];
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
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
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

  /** Ending a task and readying its pull request ask first. */
  const press = (a: TaskAction) => (a === 'cancel' ? setConfirmCancel(true) : a === 'accept' ? setConfirmAccept(true) : void run(a));

  const run = async (a: TaskAction) => {
    setBusy(true);
    setResult(null);
    const r = await postAction(`/api/tasks/${t.id}/${a}`, { planHash: t.planHash ?? '', notes }, session.csrf);
    setBusy(false);
    setResult({ ok: r.ok, text: r.ok ? 'Sent.' : [r.title, r.error].filter(Boolean).join(': ') || 'Masna refused.' });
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
            Send back for changes
          </Button>
        </form>
      )}
      {result && (
        <p role="status" className={`order-first basis-full text-xs break-words ${result.ok ? 'text-dim' : 'text-bad'}`}>
          {result.text}
        </p>
      )}
      {actions.some((a) => inMenu.includes(a)) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon" aria-label="More actions" title="More actions" disabled={busy} className={narrowMenu && !menu ? '@[540px]:hidden' : undefined}>
              <Ellipsis aria-hidden />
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
          {a === 'retry' ? retryLabel(t, detail.asks?.moreRounds) : ACTION_LABELS[a]}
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
        open={confirmCancel}
        title={`Cancel task #${t.num}?`}
        body="Masna stops its running agent and works on it no more. Any open pull request stays open."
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
