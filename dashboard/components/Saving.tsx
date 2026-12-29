'use client';

// What a Save button shows while it works, and the confirmation after. Saving waits for the page's
// data to come back, so the page never flashes the old values between the click and the update.

import { CheckCircle2, Loader2 } from 'lucide-react';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Button } from './ui/button';

/** The button's label: a spinner and `busy` while saving, otherwise `idle`. */
export function SaveLabel({ busy, idle, busyText = 'Saving…' }: { busy: boolean; idle: ReactNode; busyText?: string }) {
  return busy ? (
    <span className="inline-flex items-center gap-2">
      <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />
      {busyText}
    </span>
  ) : (
    <>{idle}</>
  );
}

/** A button that spins and says what it is doing until its request is done, so no press looks ignored. */
export function BusyButton({ onClick, busyText = 'Saving…', disabled, children, ...props }: Omit<ComponentProps<typeof Button>, 'onClick' | 'asChild'> & { onClick: () => unknown; busyText?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type="button"
      {...props}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      onClick={async () => {
        setBusy(true);
        try {
          await onClick();
        } finally {
          setBusy(false);
        }
      }}
    >
      <SaveLabel busy={busy} idle={children} busyText={busyText} />
    </Button>
  );
}

/** A green "saved" line that fades after a few seconds. `stamp` changes with each new save. */
export function SavedNote({ text, stamp, className = '' }: { text: string | null; stamp?: number; className?: string }) {
  const [shown, setShown] = useState(Boolean(text));
  useEffect(() => {
    if (!text) return setShown(false);
    setShown(true);
    const t = setTimeout(() => setShown(false), 6000);
    return () => clearTimeout(t);
  }, [text, stamp]);
  return (
    <p role="status" className={`inline-flex items-center gap-1.5 text-[13px] text-ok transition-opacity duration-500 ${shown && text ? 'opacity-100' : 'opacity-0'} ${className}`}>
      {text && (
        <>
          <CheckCircle2 aria-hidden className="size-4 shrink-0" />
          {text}
        </>
      )}
    </p>
  );
}
