import type { Signal } from '@api/types.ts';

const pad = (n: number) => String(n).padStart(2, '0');

export function elapsed(fromIso: string, now: number): string {
  const s = Math.max(0, Math.floor((now - Date.parse(fromIso)) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
  return `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`;
}

export function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export function usd(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  if (n !== 0 && Math.abs(n) < 0.01) return `$${Number(n.toPrecision(1))}`;
  return `$${n.toFixed(2)}`;
}

const LABELS: Record<Signal, string> = { running: 'Running', needs_person: 'Needs you', broke_main: 'Broke main', done: 'Done', idle: 'Waiting' };

export function signalLabel(s: Signal): string {
  return LABELS[s];
}
