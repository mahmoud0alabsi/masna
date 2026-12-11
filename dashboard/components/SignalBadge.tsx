import type { Signal } from '@api/types.ts';
import { signalLabel } from '../lib/format';

export const SIGNAL_TEXT: Record<Signal, string> = {
  running: 'text-teal',
  needs_person: 'text-amber',
  broke_main: 'text-coral',
  done: 'text-green',
  idle: 'text-dim',
};
export const SIGNAL_BG: Record<Signal, string> = {
  running: 'bg-teal',
  needs_person: 'bg-amber',
  broke_main: 'bg-coral',
  done: 'bg-green',
  idle: 'bg-dim',
};
export const SIGNAL_BORDER: Record<Signal, string> = {
  running: 'border-l-teal',
  needs_person: 'border-l-amber',
  broke_main: 'border-l-coral',
  done: 'border-l-green',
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
