// The numbers of the plan limits, from what the engine last read. A figure whose window has reset
// since then says nothing about the new window, so it is left blank rather than shown as current.

import type { UsageAgent } from '@api/types.ts';

export type PlanWindow = UsageAgent['windows'][number];

const HOUR = 3600_000;
const LENGTH: Record<PlanWindow['window'], number> = { '5h': 5 * HOUR, week: 7 * 24 * HOUR };
export const WINDOW_NAME: Record<PlanWindow['window'], string> = { '5h': '5-hour', week: 'Weekly' };
const NAMES: Record<UsageAgent['id'], string> = { 'claude-code': 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };
/** Before this much of a window has gone, its pace says nothing about where it ends. */
const PROJECT_AFTER = 25;

export const agentName = (id: UsageAgent['id']): string => NAMES[id];

export interface WindowState {
  window: PlanWindow['window'];
  resetsAt: string;
  /** Null once the window has reset since it was read. */
  used: number | null;
  left: number | null;
  /** Percent of the window's time that has passed. */
  gone: number;
  resetsIn: string | null;
}

export function span(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(min / 60);
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h ? `${h}h ${min % 60}m` : `${min}m`;
}

export function windowState(w: PlanWindow, now: number): WindowState {
  const rest = Date.parse(w.resetsAt) - now;
  const open = rest > 0;
  return {
    window: w.window,
    resetsAt: w.resetsAt,
    used: open ? w.used : null,
    left: open ? 100 - w.used : null,
    gone: Math.min(100, Math.max(0, Math.round((1 - rest / LENGTH[w.window]) * 100))),
    resetsIn: open ? span(rest) : null,
  };
}

export type Pace = { kind: 'used-up' } | { kind: 'early' } | { kind: 'runs-out' } | { kind: 'fits'; at: number };

export function pace(s: WindowState): Pace | null {
  if (s.used === null) return null;
  if (s.used >= 100) return { kind: 'used-up' };
  if (s.gone < PROJECT_AFTER) return { kind: 'early' };
  const at = Math.round((s.used / s.gone) * 100);
  return at > 100 ? { kind: 'runs-out' } : { kind: 'fits', at };
}

export type Tone = 'ok' | 'warn' | 'bad';
export const tone = (used: number | null): Tone => (used === null || used < 75 ? 'ok' : used < 100 ? 'warn' : 'bad');

export interface ChipAgent {
  id: UsageAgent['id'];
  used: number;
  /** When a used-up agent can be used again. */
  backAt: string | null;
}

const spent = (a: UsageAgent, now: number) => a.windows.filter((w) => w.used >= 100 && Date.parse(w.resetsAt) > now).sort((x, y) => Date.parse(y.resetsAt) - Date.parse(x.resetsAt));

/** One gauge for each agent with a current reading: its fuller window. */
export function chipAgents(agents: UsageAgent[], now: number): ChipAgent[] {
  return agents.flatMap((a) => {
    const used = a.windows.flatMap((w) => windowState(w, now).used ?? []);
    return a.plan === 'subscription' && used.length ? [{ id: a.id, used: Math.max(...used), backAt: spent(a, now)[0]?.resetsAt ?? null }] : [];
  });
}

/** The agent closest to its limit: the one a phone has room for. */
export const tightest = (agents: ChipAgent[]): UsageAgent['id'] | null => [...agents].sort((a, b) => b.used - a.used)[0]?.id ?? null;

export function limitNotice(agents: UsageAgent[], now: number): { name: string; window: string; until: string } | null {
  for (const a of agents) {
    const w = spent(a, now)[0];
    if (w) return { name: agentName(a.id), window: WINDOW_NAME[w.window].toLowerCase(), until: w.resetsAt };
  }
  return null;
}

/** The weekday each seventh of a weekly window starts on. */
export function weekDays(resetsAt: string, timeZone?: string): string[] {
  const start = Date.parse(resetsAt) - LENGTH.week;
  return Array.from({ length: 7 }, (_, i) => new Date(start + i * 24 * HOUR).toLocaleDateString('en-US', { weekday: 'short', timeZone }));
}
