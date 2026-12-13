import type { Tone } from '../lib/projects';

const DOT: Record<Tone, string> = {
  done: 'bg-st-done',
  working: 'bg-st-working',
  needs: 'bg-st-needs',
  stuck: 'bg-st-stuck',
  idle: 'bg-st-idle',
};

/** A small coloured light with its words beside it, so the colour is never the only signal. */
export function StatusLight({ tone, label, pulse, className = '' }: { tone: Tone; label: string; pulse?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <span aria-hidden className={`size-2 shrink-0 rounded-full ${DOT[tone]} ${pulse ? 'sf-pulse' : ''}`} />
      <span>{label}</span>
    </span>
  );
}
