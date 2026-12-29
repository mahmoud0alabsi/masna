'use client';

// The steps agents could not make while building. Masna prepares the CI ones and shows the exact
// change; nothing is pushed until you approve it. The others are listed for you to do.

import { useState } from 'react';
import type { TaskDetail } from '@api/types.ts';
import { refusalText, taskStep } from '../../lib/api';
import { useSession } from '../LiveProvider';
import { Button } from '../ui/button';

type Step = NonNullable<TaskDetail['steps']>[number];
const STATE: Record<Step['status'], string> = { todo: 'Waiting to be prepared', prepared: 'Ready for your approval', done: 'Done', yours: 'Yours to do' };

export function ManualSteps({ task, state, steps }: { task: number; state: string; steps: Step[] }) {
  return (
    <section aria-label="Manual steps" className="flex flex-col gap-3 rounded-[10px] p-3.5 ring-1 ring-line ring-inset">
      <h2 className="text-sm font-semibold text-ink">Manual steps</h2>
      <ol className="flex flex-col gap-3">
        {steps.map((s, i) => (
          <StepRow key={i} task={task} state={state} index={i} step={s} />
        ))}
      </ol>
    </section>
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

  return (
    <li className="flex flex-col gap-2 text-[13px]">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="min-w-0 flex-1 text-ink">{index + 1}. {step.text}</span>
        <span className={`text-xs font-semibold ${step.status === 'done' ? 'text-ok' : step.status === 'todo' ? 'text-dim' : 'text-you'}`}>{STATE[step.status]}</span>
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
      <div className="flex flex-wrap gap-2">
        {step.status === 'prepared' && open && (
          <Button type="button" size="sm" disabled={busy} onClick={() => void act('approve')}>Approve and push</Button>
        )}
        {again && (
          <Button type="button" variant="outline" size="sm" disabled={busy || !note.trim()} onClick={() => void act('redo')}>Ask for changes</Button>
        )}
        {(step.status === 'prepared' || step.status === 'yours') && open && (
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void act('done')}>I did it myself</Button>
        )}
      </div>
      {refused && <p role="alert" className="text-xs text-bad">{refused}</p>}
    </li>
  );
}
