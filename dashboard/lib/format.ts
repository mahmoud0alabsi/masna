import type { Signal } from '@api/types.ts';

const pad = (n: number) => String(n).padStart(2, '0');

export function elapsed(fromIso: string, now: number): string {
  const s = Math.max(0, Math.floor((now - Date.parse(fromIso)) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
  return `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`;
}

/** A span of time in its two largest units: "42s", "5m", "3h 7m", "2d 5h". */
export function durationText(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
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

type SpendTotalLike = { usd: number; unknownTokens: number; unknownCalls: number; calls: number };

/** Dollars, plus the tokens of calls with no known price (never guessed into dollars). */
export function spendText(t: SpendTotalLike): string {
  const unknown = t.unknownCalls ? `${t.unknownTokens.toLocaleString('en-US')} tokens, price unknown` : '';
  if (!unknown) return usd(t.usd);
  return t.calls > t.unknownCalls ? `${usd(t.usd)} + ${unknown}` : unknown;
}

const SOURCE_LABEL: Record<string, string> = {
  risk_check: 'risk check', plan: 'planning agent', build: 'coding agent', review: 'review agent', challenge: 'challenger', fix: 'fixing agent',
  pr_comments: 'PR comment fixes', ci_fix: 'CI fixes', conflict: 'conflict fixes',
};

/** Short names for the models the factory knows; anything else shows as written. */
const MODEL_LABEL: Record<string, string> = {
  'claude-opus-5-6': 'Opus 5.6', 'claude-sonnet-5-6': 'Sonnet 5.6',
  'claude-opus-5-5': 'Opus 5.5', 'claude-sonnet-5-5': 'Sonnet 5.5', 'claude-haiku-5-5': 'Haiku 5.5', 'claude-fable-5-2': 'Fable 5.2',
  opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', fable: 'Fable', unknown: 'Not recorded',
};
/** A Claude model newer than the list above still reads as "Opus 5.7". */
const newerClaude = (m: string): string | null => {
  const x = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(m);
  return x ? `${x[1].charAt(0).toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] ? `.${x[3]}` : ''}` : null;
};
export const modelLabel = (m: string): string => MODEL_LABEL[m] ?? newerClaude(m) ?? m;
export function sourceLabel(s: string): string {
  const l = SOURCE_LABEL[s] ?? s;
  return l.charAt(0).toUpperCase() + l.slice(1);
}
