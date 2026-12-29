'use client';

// A note for the agents, written by the person: the pull request sent back with what should
// change, or a hint for a task that is stuck. Sending it starts agent work, so the dialog says
// what will happen first; the engine may refuse, and its reason shows here with the note kept.

import { useId, useState, type RefObject } from 'react';
import { refusalText, taskAsk } from '../../lib/api';
import { useSession } from '../LiveProvider';
import { SaveLabel } from '../Saving';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { useQueryParam } from '../useQuery';

export type NoteKind = 'send-back' | 'hint' | 'note';

const WORDS: Record<NoteKind, { title: string; label: string; placeholder: string; send: string; sending: string }> = {
  'send-back': { title: 'Send back with a note', label: 'What should change?', placeholder: 'Say what to change, in your own words.', send: 'Send back', sending: 'Sending…' },
  note: { title: 'Send a note', label: 'What should the agent know?', placeholder: 'Say what to do differently, or what it is missing.', send: 'Send a note', sending: 'Sending…' },
  hint: { title: 'Give the agents a hint', label: 'What should the agents know?', placeholder: 'Say which side is right, or what they keep missing.', send: 'Send the hint', sending: 'Sending…' },
};

export function NoteDialog({ task, kind, pr, fixing, open, onOpenChange, returnFocus }: {
  task: number;
  kind: NoteKind;
  /** The task's pull request, for the sentence that says what happens. */
  pr?: number | null;
  /** With a hint: the task is stuck on a fix, so the person says how many rounds it may take. */
  fixing?: boolean;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** The button that opened it: the keyboard goes back there when it closes. */
  returnFocus?: RefObject<HTMLButtonElement | null>;
}) {
  const { session } = useSession();
  const [, setTab] = useQueryParam('tab', '');
  const [note, setNote] = useState('');
  const [rounds, setRounds] = useState(1);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  // Set when the note was saved for a later agent, which the person should know before the dialog goes.
  const [later, setLater] = useState(false);
  const id = useId();
  const w = WORDS[kind];

  const close = (o: boolean) => {
    if (busy) return;
    if (!o) (setRefused(null), setLater(false));
    onOpenChange(o);
  };

  const send = async (stop = false) => {
    if (!session || busy || !note.trim()) return;
    setBusy(true);
    setRefused(null);
    const r = kind === 'note' ? await taskAsk.note(task, note, stop, session.csrf) : kind === 'hint' ? await taskAsk.hint(task, note, rounds, session.csrf) : await taskAsk.sendBack(task, note, session.csrf);
    setBusy(false);
    if (!r.ok) return setRefused(refusalText(r));
    setNote('');
    if (r.heard === 'next') return setLater(true);
    onOpenChange(false);
    // Back to the tab the task opens on, which shows the agent at work.
    setTab('');
    window.dispatchEvent(new PopStateEvent('popstate'));
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        className="sm:max-w-lg"
        onCloseAutoFocus={(e) => {
          if (!returnFocus?.current) return;
          e.preventDefault();
          returnFocus.current.focus();
        }}
      >
        <DialogTitle>{w.title}</DialogTitle>
        <DialogDescription>
          {kind === 'note'
            ? 'The agent reads a note at its next step. Stop and redirect interrupts it first. The reviewers judge the change against your words too.'
            : kind === 'send-back'
            ? `The fix agent changes the code on the branch of ${pr ? `PR #${pr}` : 'this pull request'} as your note asks. The change is tested and reviewed again, and the pull request comes back to you.`
            : `Your words go to the agent that picks this task up again, and to every agent after it. Masna then retries the task${fixing ? ', with the fix rounds you choose here' : ''}.`}
        </DialogDescription>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={id} className="text-xs text-dim">
              {w.label}
            </label>
            <textarea
              id={id}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send();
              }}
              rows={5}
              maxLength={4000}
              autoFocus
              placeholder={w.placeholder}
              aria-describedby={refused ? `${id}-why` : undefined}
              className="min-h-24 rounded-md bg-panel px-2.5 py-2 text-[13px] ring-1 ring-line-2 ring-inset placeholder:text-faint"
            />
          </div>
          {kind === 'hint' && fixing && (
            <label className="flex items-center gap-2 text-xs text-dim">
              Fix rounds it may take
              <input type="number" min={1} max={10} value={rounds} onChange={(e) => setRounds(Math.min(10, Math.max(1, Math.floor(Number(e.target.value)) || 1)))} className="w-16 rounded-md bg-panel px-2 py-1 text-[13px] ring-1 ring-line-2 ring-inset" />
            </label>
          )}
          {later && (
            <p role="status" className="text-xs text-dim">
              Saved. No agent is working now, so the next one gets it.
            </p>
          )}
          {refused && (
            <p id={`${id}-why`} role="alert" className="text-xs [overflow-wrap:anywhere] text-bad">
              {refused}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => close(false)}>
              {later ? 'Close' : 'Cancel'}
            </Button>
            {kind === 'note' && (
              <Button type="button" variant="outline" disabled={busy || !note.trim() || !session} onClick={() => void send(true)}>
                Stop and redirect
              </Button>
            )}
            <Button type="submit" disabled={busy || !note.trim() || !session}>
              <SaveLabel busy={busy} busyText={w.sending} idle={w.send} />
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
