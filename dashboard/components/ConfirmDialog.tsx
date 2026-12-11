'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** A native <dialog>: focus is trapped, Esc cancels, and the confirm button says exactly what happens. */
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
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg border border-line bg-panel p-5 text-ink backdrop:bg-black/50"
    >
      <h2 className="text-base font-semibold">{title}</h2>
      {body && <div className="mt-2 text-sm text-dim">{body}</div>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise">
          Keep as is
        </button>
        <button
          type="button"
          autoFocus
          onClick={onConfirm}
          className={`rounded-md px-3 py-1.5 text-sm font-medium ${danger ? 'bg-coral text-bg' : 'bg-teal text-bg'}`}
        >
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
