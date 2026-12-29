'use client';

// The steps agents could not make while building. Masna prepares the CI ones and shows the exact
// change; nothing is pushed until you approve it. The others are listed for you to do.

import { Check, ChevronRight, CircleDashed, CircleUser, Eye } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { TaskDetail } from '@api/types.ts';
import { refusalText, taskStep } from '../../lib/api';
import { codeRuns, stepParts } from '../../lib/steps';
import { readStored, store } from '../../lib/stored';
import { useSession } from '../LiveProvider';
import { BusyButton } from '../Saving';
import { Button } from '../ui/button';

type Step = NonNullable<TaskDetail['steps']>[number];
const STATE: Record<Step['status'], string> = { todo: 'Waiting to be prepared', prepared: 'Ready for your approval', done: 'Done', yours: 'Yours to do' };
const LOOK: Record<Step['status'], { icon: typeof Check; ink: string }> = {
  todo: { icon: CircleDashed, ink: 'text-dim ring-line-2' },
  prepared: { icon: Eye, ink: 'bg-you-bg text-you ring-transparent' },
  yours: { icon: CircleUser, ink: 'bg-you-bg text-you ring-transparent' },
  done: { icon: Check, ink: 'text-ok ring-line-2' },
};

export function ManualSteps({ task, state, steps }: { task: number; state: string; steps: Step[] }) {
  const done = steps.filter((s) => s.status === 'done').length;
  const yours = steps.filter((s) => s.status === 'prepared' || s.status === 'yours').length;
  // Folded or not is remembered for each task; the head still says how many wait for you.
  const [open, setOpen] = useState(true);
  const key = `sf:steps:${task}`;
  useEffect(() => setOpen(readStored(key) !== 'closed'), [key]);
  const toggle = () => {
    store(key, open ? 'closed' : 'open');
    setOpen(!open);
  };
  return (
    <section aria-label="Manual steps" className="rounded-[10px] ring-1 ring-line ring-inset">
      <h2>
        <button type="button" aria-expanded={open} onClick={toggle} className="flex w-full flex-wrap items-center justify-between gap-x-3 rounded-[10px] px-3.5 py-2.5 text-left hover:bg-sunk/60 focus-visible:-outline-offset-2">
          <span className="flex items-center gap-2 text-sm font-semibold text-ink">
            <ChevronRight aria-hidden className={`size-3.5 text-faint transition-transform ${open ? 'rotate-90' : ''}`} />
            Manual steps
          </span>
          <span className="text-xs font-normal text-dim">
            {done} of {steps.length} done · {yours ? <span className="text-you">{yours} waiting for you</span> : done === steps.length ? 'all finished' : 'nothing for you yet'}
          </span>
        </button>
      </h2>
      {/* Hidden, not removed: a note half typed survives folding. */}
      <ol className={`divide-y divide-line border-t border-line ${open ? '' : 'hidden'}`}>
        {steps.map((s, i) => (
          <StepRow key={i} task={task} state={state} index={i} step={s} />
        ))}
      </ol>
    </section>
  );
}

function Marked({ text }: { text: string }) {
  return codeRuns(text).map((r, i) =>
    r.code ? (
      <code key={i} className="rounded-[5px] bg-sunk px-1 py-px font-mono text-[11.5px] break-words text-ink ring-1 ring-line ring-inset">
        {r.text}
      </code>
    ) : (
      r.text
    ),
  );
}

function StepRow({ task, state, index, step }: { task: number; state: string; index: number; step: Step }) {
  const { session } = useSession();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const open = state === 'pr_open';
  // A pushed step can be asked for again while the PR is open, or when CI on it left the task stuck.
  const again = step.files.length > 0 && (step.status === 'prepared' || ((step.status === 'done' || step.status === 'yours') && (open || state === 'stuck')));

  const act = async (what: 'approve' | 'redo' | 'done') => {
    if (!session || busy) return;
    setBusy(true);
    setRefused(null);
    const r = await taskStep(task, index, what, { hash: step.hash, note }, session.csrf);
    setBusy(false);
    if (!r.ok) return setRefused(refusalText(r));
    setNote('');
  };

  const { title, body } = stepParts(step.text);
  const { icon: Icon, ink } = LOOK[step.status];

  return (
    <li className="flex gap-3 px-3.5 py-3 text-[13px]">
      <span aria-hidden className={`grid size-[22px] shrink-0 place-items-center rounded-full text-xs ring-1 ring-inset ${step.status === 'done' ? 'text-ok ring-ok' : 'text-dim ring-line-2'}`}>
        {step.status === 'done' ? <Check className="size-3.5" /> : index + 1}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <span className="min-w-0 flex-1 basis-60 font-medium text-ink">
            <span className="sr-only">Step {index + 1}: </span>
            <Marked text={title} />
          </span>
          <span className={`flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-medium ring-1 ring-inset ${ink}`}>
            <Icon aria-hidden className="size-3" />
            {STATE[step.status]}
          </span>
        </div>
        {body && (
          <p className="max-w-[80ch] leading-[1.7] whitespace-pre-line text-dim">
            <Marked text={body} />
          </p>
        )}
      </div>
      {step.note && <p className="text-xs text-dim">{step.note}</p>}
      {step.patch && step.status === 'prepared' && (
        <pre className="max-h-80 overflow-auto rounded-md bg-sunk p-2.5 font-mono text-[11.5px] leading-[1.5] text-ink">{step.patch}</pre>
      )}
      {again && (
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          aria-label={`What to change in step ${index + 1}`}
          placeholder="What should change? Then press Ask for changes."
          className="rounded-md bg-transparent px-2.5 py-1.5 text-xs text-ink ring-1 ring-line ring-inset"
        />
      )}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {step.status === 'prepared' && open && (
          <BusyButton size="sm" busyText="Pushing…" disabled={busy} onClick={() => act('approve')}>Approve and push</BusyButton>
        )}
        {again && (
          <BusyButton variant="outline" size="sm" busyText="Asking…" disabled={busy || !note.trim()} onClick={() => act('redo')}>Ask for changes</BusyButton>
        )}
        {(step.status === 'prepared' || step.status === 'yours') && open && (
          <BusyButton variant="outline" size="sm" disabled={busy} onClick={() => act('done')}>I did it myself</BusyButton>
        )}
      </div>
      {refused && <p role="alert" className="text-xs text-bad">{refused}</p>}
      </div>
    </li>
  );
}
