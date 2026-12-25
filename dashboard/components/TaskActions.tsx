'use client';

import { useState } from 'react';
import type { TaskDetail } from '@api/types.ts';
import { postAction } from '../lib/api';
import { ACTION_LABELS, taskActions, type TaskAction } from '../lib/tasks';
import { ConfirmDialog } from './ConfirmDialog';
import { useSession } from './LiveProvider';

/** The buttons a task offers, with revise notes, a confirm on cancel, and the server's answer inline. */
export function TaskActions({ detail }: { detail: TaskDetail }) {
  const { session } = useSession();
  const [notes, setNotes] = useState('');
  const [revising, setRevising] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  if (!session) return null;

  const t = detail.task;
  let actions = taskActions(t, session.can);
  const approvalBlocked = t.state === 'plan_review' && !detail.canApproveHere;
  if (approvalBlocked) actions = actions.filter((a) => a !== 'approve' && a !== 'revise');

  // The notes box serves both kinds of "send it back": the plan's and the tests'.
  const asksNotes = (a: TaskAction) => a === 'revise' || a === 'tests-revise';
  const sendBack: TaskAction = t.state === 'test_review' ? 'tests-revise' : 'revise';

  const run = async (a: TaskAction) => {
    setBusy(true);
    setResult(null);
    const r = await postAction(`/api/tasks/${t.id}/${a}`, { planHash: t.planHash ?? '', notes }, session.csrf);
    setBusy(false);
    setResult({ ok: r.ok, text: r.ok ? 'Sent.' : [r.title, r.error].filter(Boolean).join(': ') || 'The factory refused.' });
    if (r.ok) {
      setRevising(false);
      setNotes('');
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {approvalBlocked && detail.approveNote && <p className="rounded-md border border-you/40 bg-you-bg px-3 py-2 text-xs text-ink">{detail.approveNote}</p>}
      {actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {actions.map((a) => (
            <button
              key={a}
              type="button"
              disabled={busy}
              onClick={() => (asksNotes(a) ? setRevising((v) => !v) : a === 'cancel' ? setConfirmCancel(true) : run(a))}
              aria-expanded={asksNotes(a) ? revising : undefined}
              className={`rounded-md px-3 py-1.5 text-sm disabled:opacity-50 ${
                a === 'approve' || a === 'tests-approve' ? 'bg-main font-medium text-on-main hover:opacity-90' : a === 'cancel' ? 'border border-line-2 text-dim hover:text-bad' : 'border border-line-2 hover:bg-sunk'
              }`}
            >
              {ACTION_LABELS[a]}
            </button>
          ))}
        </div>
      )}
      {revising && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (notes.trim()) void run(sendBack);
          }}
        >
          <label htmlFor={`notes-${t.id}`} className="text-xs text-dim">
            {sendBack === 'tests-revise' ? 'What should change in the tests?' : 'What should change in the plan?'}
          </label>
          <textarea id={`notes-${t.id}`} value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className="rounded-md border border-line-2 bg-sunk px-2 py-1.5 text-sm" />
          <button type="submit" disabled={busy || !notes.trim()} className="self-start rounded-md border border-line-2 px-3 py-1.5 text-sm hover:bg-sunk disabled:opacity-50">
            Send back for changes
          </button>
        </form>
      )}
      {result && (
        <p role="status" className={`break-words text-xs ${result.ok ? 'text-dim' : 'text-bad'}`}>
          {result.text}
        </p>
      )}
      <ConfirmDialog
        open={confirmCancel}
        title={`Cancel task #${t.id}?`}
        body="The factory stops working on it. Any open PR stays open."
        confirmLabel="Cancel task"
        danger
        onCancel={() => setConfirmCancel(false)}
        onConfirm={() => {
          setConfirmCancel(false);
          void run('cancel');
        }}
      />
    </div>
  );
}
