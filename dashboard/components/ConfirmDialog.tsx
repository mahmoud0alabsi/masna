'use client';

import { useRef, type ReactNode } from 'react';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';

/** Asks before an action: focus is trapped, Esc cancels, focus returns, and the confirm button says exactly what happens. */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  danger,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm(): void;
  onCancel(): void;
}) {
  // There is no trigger element, so remember what had focus and give it back on close.
  // Read during render, before the dialog's own effects move focus inside it.
  const back = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current && typeof document !== 'undefined') back.current = document.activeElement as HTMLElement | null;
  wasOpen.current = open;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          back.current?.focus();
        }} className="w-[min(28rem,calc(100vw-2rem))] gap-0 border-line bg-panel p-5 text-ink">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold">{title}</DialogTitle>
          {body ? <DialogDescription asChild><div className="mt-1 text-sm text-dim">{body}</div></DialogDescription> : <DialogDescription className="sr-only">{confirmLabel}</DialogDescription>}
        </DialogHeader>
        <DialogFooter className="mt-5 gap-2">
          <Button variant="outline" onClick={onCancel} className="border-line bg-transparent hover:bg-raise">
            Keep as is
          </Button>
          <Button autoFocus onClick={onConfirm} className={danger ? 'bg-st-stuck text-on-accent hover:bg-st-stuck/90' : 'bg-teal text-bg hover:bg-teal/90'}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
