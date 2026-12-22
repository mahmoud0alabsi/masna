'use client';

// Pieces the task page's tabs share.

import { ChevronRight, CircleAlert, CircleCheck, CircleDashed, CircleQuestionMark, CircleSlash, CircleStop, CircleX, GitCompareArrows, LoaderCircle, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export type Mark = 'done' | 'changed' | 'warn' | 'failed' | 'unverified' | 'skipped' | 'stopped' | 'question' | 'running';

const MARKS: Record<Mark, [LucideIcon, string, string]> = {
  done: [CircleCheck, 'text-st-done', 'Done'],
  changed: [GitCompareArrows, 'text-st-needs', 'Changed on purpose'],
  warn: [CircleAlert, 'text-st-needs', 'Look at this'],
  failed: [CircleX, 'text-st-stuck', 'Failed'],
  unverified: [CircleDashed, 'text-st-needs', 'Not verified'],
  skipped: [CircleSlash, 'text-dim', 'Skipped'],
  stopped: [CircleStop, 'text-dim', 'Stopped'],
  question: [CircleQuestionMark, 'text-dim', 'Question'],
  running: [LoaderCircle, 'text-st-working animate-spin motion-reduce:animate-none', 'Running'],
};

/** A status icon: shape and colour, with the word for screen readers. */
export function StatusIcon({ mark, label }: { mark: Mark; label?: string }) {
  const [Icon, cls, word] = MARKS[mark];
  return (
    <span className="relative grid h-5 w-[18px] shrink-0 place-items-center">
      <Icon aria-hidden className={`size-[18px] ${cls}`} strokeWidth={1.8} />
      <span className="sr-only">{label ?? word}: </span>
    </span>
  );
}

export const CARD = 'rounded-lg border border-line bg-panel';

export function CardHead({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-3">
      <h3 className="mr-auto text-[13px] font-semibold">{title}</h3>
      {note && <span className="text-xs text-dim">{note}</span>}
      {children}
    </div>
  );
}

/** A part that folds away. */
export function Fold({ title, note, open, children }: { title: string; note?: ReactNode; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className={`group ${CARD}`}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-3 focus-visible:outline-2 focus-visible:outline-st-working [&::-webkit-details-marker]:hidden">
        <h3 className="text-[13px] font-semibold">{title}</h3>
        {note && <span className="mono text-xs text-dim">{note}</span>}
        <ChevronRight aria-hidden className="ml-auto size-4 text-dim transition-transform group-open:rotate-90" />
      </summary>
      <div className="px-3.5 pb-3.5">{children}</div>
    </details>
  );
}

export function Stat({ label, value, detail, tone = 'idle', onClick }: { label: string; value: string; detail: string; tone?: 'done' | 'needs' | 'stuck' | 'idle'; onClick?: () => void }) {
  const ink = { done: 'text-st-done', needs: 'text-st-needs', stuck: 'text-st-stuck', idle: 'text-ink' }[tone];
  const body = (
    <>
      <span className="text-[11px] text-dim">{label}</span>
      <span className={`text-[15px] leading-5 font-semibold ${ink}`}>{value}</span>
      <span className="text-[11px] leading-4 text-dim">{detail}</span>
    </>
  );
  const cls = `flex min-w-0 flex-col gap-0.5 px-2.5 py-2 text-left ${CARD}`;
  return onClick ? (
    <button type="button" onClick={onClick} className={`${cls} hover:bg-raise focus-visible:outline-2 focus-visible:outline-st-working`}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}
