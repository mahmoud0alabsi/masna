import type { Signal } from '@api/types.ts';
import { signalLabel } from '../lib/format';

export const SIGNAL_TEXT: Record<Signal, string> = {
  running: 'text-st-working',
  needs_person: 'text-st-needs',
  broke_main: 'text-st-stuck',
  done: 'text-st-done',
  idle: 'text-dim',
};
export const SIGNAL_BG: Record<Signal, string> = {
  running: 'bg-st-working',
  needs_person: 'bg-st-needs',
  broke_main: 'bg-st-stuck',
  done: 'bg-st-done',
  idle: 'bg-dim',
};
export const SIGNAL_BORDER: Record<Signal, string> = {
  running: 'border-l-st-working',
  needs_person: 'border-l-st-needs',
  broke_main: 'border-l-st-stuck',
  done: 'border-l-st-done',
  idle: 'border-l-line',
};

/** A coloured dot plus words: colour never carries the meaning alone. */
export function SignalBadge({ signal, label }: { signal: Signal; label?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${SIGNAL_TEXT[signal]}`}>
      <span className={`inline-block h-1.5 w-1.5 rounded-full ${SIGNAL_BG[signal]} ${signal === 'running' ? 'sf-pulse' : ''}`} aria-hidden />
      {label ?? signalLabel(signal)}
    </span>
  );
}
