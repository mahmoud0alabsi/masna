'use client';

// One step of setup as a row of the list: its number or tick, its name, how it stands, and under
// it (when open) what is left with the action that does it. Only the next step's mark is filled.

import { Check, ChevronDown } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { Chip } from '../../Chip';

export type StepState = 'done' | 'needs-you' | 'optional' | 'later';

const WORD: Record<StepState, string> = { done: 'Done', 'needs-you': 'Needs you', optional: 'Optional', later: 'Later' };

function Mark({ n, state, next }: { n: number; state: StepState; next: boolean }) {
  const look =
    state === 'done'
      ? 'bg-ok-bg text-ok'
      : next
        ? 'bg-you text-on-accent'
        : state === 'later'
          ? 'text-faint ring-1 ring-line ring-inset'
          : 'text-dim ring-1 ring-line-2 ring-inset';
  return (
    <span aria-hidden className={`relative z-10 grid size-6 shrink-0 place-items-center rounded-full font-mono text-[11px] font-medium ${look}`}>
      {state === 'done' ? <Check className="size-3.5" strokeWidth={2} /> : n}
    </span>
  );
}

interface Props {
  n: number;
  title: string;
  state: StepState;
  /** The step to do now: the one filled mark on the page, and the one that says "Needs you". */
  next: boolean;
  last: boolean;
  open: boolean;
  onToggle: () => void;
  /** Said under the name whether the step is open or not, such as why it has to wait. */
  note?: string;
  /** What the open step shows. Without it the row does not open. */
  children?: ReactNode;
}

export function StepRow({ n, title, state, next, last, open, onToggle, note, children }: Props) {
  const id = useId();
  const head = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={`text-[13px] leading-6 font-[550] ${state === 'done' || state === 'later' ? 'text-dim' : 'text-ink'}`}>{title}</span>
        {note && <span className="text-xs text-dim">{note}</span>}
      </span>
      {next || state === 'optional' ? (
        <Chip tone={next ? 'you' : 'neutral'} className="mt-0.5">
          {WORD[state]}
        </Chip>
      ) : (
        // The mark says it for the eye: a tick, or a number still to come.
        <span className="sr-only">({WORD[state]})</span>
      )}
    </>
  );
  return (
    <li className="relative flex gap-3.5 pb-1.5">
      {/* The line down to the next step. */}
      {!last && <span aria-hidden className="absolute top-6 bottom-0 left-3 w-px -translate-x-1/2 bg-line" />}
      <span className="pt-2">
        <Mark n={n} state={state} next={next} />
      </span>
      <div className={`min-w-0 flex-1 rounded-[10px] ${open ? 'bg-sunk/60 ring-1 ring-line ring-inset' : ''}`}>
        {children ? (
          <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} className={`flex w-full items-start gap-3 rounded-[10px] px-3 py-2 text-left ${open ? '' : 'hover:bg-sunk/60'}`}>
            {head}
            <ChevronDown aria-hidden className={`mt-1 size-4 shrink-0 text-faint motion-safe:transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        ) : (
          <div className="flex items-start gap-3 px-3 py-2">{head}</div>
        )}
        {children && (
          <div id={id} className={`flex-col gap-3 px-3 pt-0.5 pb-3.5 text-[13px] ${open ? 'flex' : 'hidden'}`}>
            {children}
          </div>
        )}
      </div>
    </li>
  );
}
