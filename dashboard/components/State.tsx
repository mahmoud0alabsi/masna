import type { ReactNode } from 'react';

/** Loading, empty and error states: every view has all three. */
export function State({ kind, text, children }: { kind: 'loading' | 'empty' | 'error'; text?: string; children?: ReactNode }) {
  if (kind === 'loading') {
    return (
      <div role="status" className="flex items-center gap-2 px-1 py-6 text-sm text-dim">
        <span className="sf-pulse inline-block h-2 w-2 rounded-full bg-st-working" aria-hidden />
        {text ?? 'Loading…'}
      </div>
    );
  }
  if (kind === 'error') {
    return (
      <div role="alert" className="rounded-md border border-st-stuck/40 bg-st-stuck/10 px-4 py-3 text-sm">
        <strong className="text-st-stuck">Could not load this.</strong> <span className="text-ink">{text}</span>
        {children}
      </div>
    );
  }
  return (
    <div className="rounded-md border border-dashed border-line px-4 py-8 text-center text-sm text-dim">
      {text}
      {children}
    </div>
  );
}
