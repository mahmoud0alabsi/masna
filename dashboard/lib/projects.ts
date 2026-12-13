import type { NowKind, ProjectSummary } from '@api/types.ts';
import { ago } from './format.ts';

/** The colour family of a status light. Every light also carries a text label. */
export type Tone = 'done' | 'working' | 'needs' | 'stuck' | 'idle';

const utcTime = (iso: string) => new Date(iso).toISOString().slice(11, 16);

/** One line for a project: what it needs, and where it sorts (0 needs a person … 3 stopped). */
export function projectStatus(p: ProjectSummary, time: (iso: string) => string = utcTime): { tone: Tone; label: string; rank: 0 | 1 | 2 | 3 } {
  if (p.killed) {
    const label =
      p.killScope === 'global' ? 'Stopped for all projects'
      : p.killScope === 'env' ? 'Stopped by FACTORY_KILL_SWITCH'
      : p.killedAt ? `Stopped, kill switch on since ${time(p.killedAt)}`
      : 'Stopped, kill switch on';
    return { tone: 'stuck', label, rank: 3 };
  }
  if (p.signals.brokeMain) return { tone: 'stuck', label: 'Main is broken', rank: 0 };
  const n = p.signals.needsYou;
  if (n) return { tone: 'needs', label: n === 1 ? '1 PR needs you' : `${n} PRs need you`, rank: 0 };
  const first = p.now[0];
  if (first?.kind === 'awaiting_approval') return { tone: 'needs', label: `Task #${first.taskId} waits for your approval`, rank: 0 };
  if (first?.kind === 'stuck') return { tone: 'stuck', label: `Task #${first.taskId} is stuck`, rank: 0 };
  if (first || p.signals.running) return { tone: 'working', label: 'Working', rank: 1 };
  return { tone: 'done', label: 'All clear', rank: 2 };
}

export function runsText(p: ProjectSummary): string {
  if (p.mode === 'advisory') return 'Advisory · comments only';
  if (p.mode === 'observe') return 'Observe · records only';
  if (!p.tiersOn.length) return 'Enforce · every PR needs a person';
  return `Enforce · auto-merges ${p.tiersOn.join(' and ')} risk`;
}

const NOW_TEXT: Record<NowKind, (id: number) => string> = {
  awaiting_approval: (id) => `Waiting for your approval on task #${id}`,
  stuck: (id) => `Task #${id} is stuck`,
  fixing: (id) => `Fixing task #${id}`,
  reviewing: (id) => `Reviewing task #${id}`,
  building: (id) => `Building task #${id}`,
  planning: (id) => `Planning task #${id}`,
};

export function nowText(p: ProjectSummary, _nowMs: number): string {
  const [first, ...rest] = p.now;
  if (!first) {
    const n = p.signals.running;
    return n ? `Running ${n} gate job${n === 1 ? '' : 's'}` : 'Idle';
  }
  return NOW_TEXT[first.kind](first.taskId) + (rest.length ? ` · +${rest.length} more` : '');
}

export function sortProjects(ps: ProjectSummary[]): ProjectSummary[] {
  return [...ps].sort((a, b) => projectStatus(a).rank - projectStatus(b).rank || a.id.localeCompare(b.id));
}

export function liveText(lastPollAt: string | undefined, nowMs: number): string {
  return lastPollAt ? `GitHub checked ${ago(lastPollAt, nowMs)}` : 'Not checked yet';
}
