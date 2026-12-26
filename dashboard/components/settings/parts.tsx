'use client';

// The parts both Settings pages are built from, so a row, a field or a status reads the same on
// each: the page frame with its section list, a section, a setting row, a read-only value, a
// status mark, one field look, one switch, one segmented choice, a disclosure, a danger button and
// the line that answers a save.

import { Check, ChevronRight } from 'lucide-react';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Button } from '../ui/button';
import { Seg, type SegOption } from '../Seg';
import { SettingsNav, type NavGroup } from '../SettingsNav';
import { SettingsBones, Skeleton } from '../Skeleton';
import { INPUT } from '../home/setup/shared';
import type { Answer } from '../../lib/settings';

/** The one field look, for inputs and dropdowns. */
export const FIELD = `${INPUT} max-w-full`;

/** A link inside a sentence. */
export const TEXT_LINK = 'sf-tap font-medium text-ink underline decoration-line-2 underline-offset-2 hover:decoration-ink';

const ANCHOR = 'scroll-mt-28 md:scroll-mt-6';

/**
 * A settings page: the section list on the left, and beside it a column that starts with the
 * page's scope (every project, or one) and then holds the sections.
 */
export function SettingsPage({ scope, about, groups, banner, loading, children }: {
  scope: string;
  /** Left out while the page is read, when the sentence needs what is being read. */
  about?: ReactNode;
  groups: NavGroup[];
  banner?: ReactNode;
  /**
   * The values are still being read. The frame, the page's name and the section list need none of
   * them, so they are drawn as they will stay; only the content column is a placeholder.
   */
  loading?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[190px_minmax(0,720px)] md:gap-10">
      <SettingsNav groups={groups} />
      <div className="flex min-w-0 flex-col gap-7 pb-16">
        <header className="flex flex-col gap-1">
          <h1 className="font-display text-[17px] font-medium tracking-[-0.01em] break-words">{scope}</h1>
          {about ? <p className="text-[13px] text-dim">{about}</p> : <Skeleton layout="lines" rows={2} label="Loading settings" />}
          {banner}
        </header>
        {loading ? (
          <Skeleton label="Loading settings">
            <SettingsBones />
          </Skeleton>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

/** A group of settings: a title, one line saying what is in it, then its rows divided by hairlines. */
export function Section({ id, title, about, disabled, children }: { id: string; title: string; about?: ReactNode; /** True shows the values and takes no edits. */ disabled?: boolean; children: ReactNode }) {
  const rows = 'mt-2 flex min-w-0 flex-col divide-y divide-line';
  return (
    <section id={id} aria-labelledby={`${id}-h`} className={`${ANCHOR} border-t border-line-2 pt-6 text-[13px]`}>
      <h2 id={`${id}-h`} tabIndex={-1} className="font-display text-[15px] font-medium tracking-[-0.01em] outline-none">
        {title}
      </h2>
      {about && <p className="mt-0.5 text-dim">{about}</p>}
      {disabled ? (
        <fieldset disabled className={`${rows} m-0 border-0 p-0 [&_input]:opacity-70 [&_[data-slot=select-trigger]]:opacity-70 [&_[role=radio]]:cursor-default`}>
          {children}
        </fieldset>
      ) : (
        <div className={rows}>{children}</div>
      )}
    </section>
  );
}

/** A label over a few rows that belong together inside a section. */
export function Group({ id, label, aside }: { id?: string; label: string; aside?: ReactNode }) {
  return (
    <div id={id} className={`${ANCHOR} flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-0 pt-5 pb-1.5`}>
      <h3 className="text-xs font-semibold text-faint">{label}</h3>
      {aside && <span className="text-xs text-dim">{aside}</span>}
    </div>
  );
}

/**
 * One setting: its name and one line of help on the left, the control or the value at the right
 * end. `stack` puts a control that needs the width (a form, a list) on its own line below.
 * `note` is what the engine answered for this row.
 */
export function SettingRow({
  id,
  label,
  hint,
  htmlFor,
  stack,
  note,
  below,
  children,
}: {
  id?: string;
  label: ReactNode;
  hint?: ReactNode;
  htmlFor?: string;
  stack?: boolean;
  note?: Answer | null;
  /** What belongs to the row but needs its whole width: a form, a how-to. */
  below?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div id={id} className={`${ANCHOR} flex py-3 ${stack ? 'flex-col gap-2.5' : 'flex-wrap items-center justify-between gap-x-6 gap-y-2'}`}>
      <div className={`flex min-w-0 flex-col gap-0.5 ${stack ? '' : 'flex-1 basis-60'}`}>
        {htmlFor ? (
          <label htmlFor={htmlFor} className="font-medium">
            {label}
          </label>
        ) : (
          <span className="font-medium">{label}</span>
        )}
        {hint && <p className="max-w-[60ch] text-dim">{hint}</p>}
      </div>
      {children && <div className={`flex max-w-full min-w-0 flex-col gap-1.5 ${stack ? 'items-stretch' : 'items-start sm:items-end'}`}>{children}</div>}
      {below && <div className="flex min-w-0 basis-full flex-col gap-2">{below}</div>}
      {note && <Feedback note={note} className="basis-full" />}
    </div>
  );
}

/** A setting's value as text, where there is nothing to change here. */
export function Value({ children, code }: { children: ReactNode; code?: boolean }) {
  return <span className={`max-w-full min-w-0 break-words text-dim sm:text-right ${code ? 'code text-xs' : ''}`}>{children}</span>;
}

export type MarkTone = 'ok' | 'bad' | 'you' | 'masna' | 'off';
const DOT: Record<MarkTone, string> = { ok: 'bg-ok', bad: 'bg-bad', you: 'bg-you', masna: 'bg-masna', off: 'ring-1 ring-faint ring-inset' };

/** How something stands, in a word or two, with a small dot carrying the colour. */
export function Mark({ tone, children }: { tone: MarkTone; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-[7px] whitespace-nowrap">
      <span aria-hidden className={`size-[7px] shrink-0 rounded-full ${DOT[tone]}`} />
      {children}
    </span>
  );
}

export function Switch({ id, on, onChange, label, disabled }: { id?: string; on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`sf-tap relative h-5 w-9 shrink-0 rounded-full p-0 transition-colors disabled:opacity-50 ${on ? 'bg-main' : 'bg-line-2'}`}
    >
      <span className={`absolute top-0.5 left-0.5 size-4 rounded-full transition-transform ${on ? 'translate-x-4 bg-on-main' : 'translate-x-0 bg-dim'}`} />
    </button>
  );
}

/** One of a few choices, side by side. */
export function Choice<T extends string>(props: { value: T; options: SegOption<T>[]; onChange: (v: T) => void; label: string }) {
  return <Seg role="radiogroup" {...props} />;
}

/** Something most visits do not need, closed until asked for. */
export function More({ label, children, open }: { label: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="group/more min-w-0" open={open}>
      <summary className="sf-tap inline-flex cursor-pointer list-none items-center gap-1 text-dim hover:text-ink [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-3.5 shrink-0 transition-transform group-open/more:rotate-90" />
        {label}
      </summary>
      <div className="mt-2 flex min-w-0 flex-col gap-2 pl-[18px]">{children}</div>
    </details>
  );
}

/** A button for something that is hard to take back: an outline, with the word in red. */
export function DangerButton({ className = '', ...props }: ComponentProps<typeof Button>) {
  return <Button type="button" variant="outline" className={`text-bad ring-bad/40 hover:bg-bad-bg hover:ring-bad ${className}`} {...props} />;
}

/** Something to type into a terminal. */
export function Command({ children }: { children: ReactNode }) {
  return (
    <pre className="code overflow-x-auto rounded-md bg-sunk px-2.5 py-1.5 text-xs ring-1 ring-line ring-inset" tabIndex={0}>
      {children}
    </pre>
  );
}

/**
 * The line that answers a save, beside the control that sent it: a tick and the note, which fades
 * after a few seconds, or the engine's reason in red, which stays.
 */
export function Feedback({ note, className = '' }: { note: Answer | null; className?: string }) {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    setShown(true);
    if (!note?.ok) return;
    const t = setTimeout(() => setShown(false), 6000);
    return () => clearTimeout(t);
  }, [note]);
  if (!note) return null;
  if (!note.ok)
    return (
      <p role="alert" className={`min-w-0 break-words text-bad ${className}`}>
        {note.text}
      </p>
    );
  return (
    <p role="status" className={`inline-flex min-w-0 items-center gap-1.5 text-dim transition-opacity duration-500 ${shown ? 'opacity-100' : 'opacity-0'} ${className}`}>
      <Check aria-hidden className="size-3.5 shrink-0 text-ok" />
      {note.text}
    </p>
  );
}
