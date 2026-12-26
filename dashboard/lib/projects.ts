import type { NowKind, ProjectSummary } from '@api/types.ts';
import { ago } from './format.ts';
import { needsYouCount, runningTasks } from './nav.ts';

/** The colour family of a status light. Every light also carries a text label. */
export type Tone = 'done' | 'working' | 'needs' | 'stuck' | 'idle';

const utcTime = (iso: string) => new Date(iso).toISOString().slice(11, 16);

/** One line for a project: what it needs, and where it sorts (0 needs a person … 3 stopped). */
export function projectStatus(p: ProjectSummary, time: (iso: string) => string = utcTime): { tone: Tone; label: string; rank: 0 | 1 | 2 | 3 } {
  // The kill switch stops auto-merging only; advisory and observe projects keep judging.
  if (p.killed && p.mode === 'enforce') {
    const label =
      p.killScope === 'global' ? 'Stopped for all projects'
      : p.killScope === 'env' ? 'Stopped by MASNA_KILL_SWITCH'
      : p.killedAt ? `Stopped, kill switch on since ${time(p.killedAt)}`
      : 'Stopped, kill switch on';
    return { tone: 'stuck', label, rank: 3 };
  }
  if (p.signals.brokeMain) return { tone: 'stuck', label: 'Main is broken', rank: 0 };
  if (p.lastPollOk === false) return { tone: 'stuck', label: 'GitHub check failed', rank: 0 };
  // The same count as the Inbox badge: plans, tests, stuck tasks and pull requests together.
  const n = needsYouCount(p);
  const first = p.now[0];
  if (n === 1 && first?.kind === 'awaiting_approval') return { tone: 'needs', label: `Task #${first.taskId} waits for your approval`, rank: 0 };
  if (n === 1 && first?.kind === 'stuck') return { tone: 'stuck', label: `Task #${first.taskId} is stuck`, rank: 0 };
  if (n) return { tone: 'needs', label: n === 1 ? '1 needs you' : `${n} need you`, rank: 0 };
  if (first?.kind === 'awaiting_approval') return { tone: 'needs', label: `Task #${first.taskId} waits for your approval`, rank: 0 };
  if (first?.kind === 'stuck') return { tone: 'stuck', label: `Task #${first.taskId} is stuck`, rank: 0 };
  if (first || p.signals.running) return { tone: 'working', label: 'Working', rank: 1 };
  if (!p.lastPollAt) return { tone: 'idle', label: 'Not checked yet', rank: 2 };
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

export function liveText(lastPollAt: string | undefined, nowMs: number, ok = true): string {
  if (!lastPollAt) return 'Not checked yet';
  return ok ? `GitHub checked ${ago(lastPollAt, nowMs)}` : `GitHub check failed ${ago(lastPollAt, nowMs)}`;
}

/** A check is fresh within two and a half poll intervals, and never under two minutes. */
export function isFresh(lastPollAt: string | undefined, nowMs: number, everySec: number | undefined): boolean {
  if (!lastPollAt) return false;
  return nowMs - Date.parse(lastPollAt) < Math.max(120, 2.5 * (everySec ?? 0)) * 1000;
}

/** The header's one-line summary of GitHub checks across projects: a failure wins, then the newest check. */
export function factoryLive(ps: ProjectSummary[], nowMs: number): { tone: Tone; pulse: boolean; label: string } | null {
  if (!ps.length) return null;
  const failed = ps.filter((p) => p.lastPollOk === false);
  if (failed.length) return { tone: 'stuck', pulse: false, label: `GitHub check failed for ${failed.length === 1 ? failed[0].id : `${failed.length} projects`}` };
  const newest = ps.filter((p) => p.lastPollAt).sort((a, b) => b.lastPollAt!.localeCompare(a.lastPollAt!))[0];
  const fresh = newest ? isFresh(newest.lastPollAt, nowMs, newest.pollEverySec) : false;
  return { tone: fresh ? 'working' : 'idle', pulse: fresh, label: liveText(newest?.lastPollAt, nowMs) };
}

/** One small state mark on a project's row: who it concerns, and a few words. */
export interface ProjectMark {
  tone: 'you' | 'agent' | 'masna' | 'bad' | 'off';
  text: string;
}

/**
 * What a project's row on the all-projects Inbox says about it, most pressing first: what is broken,
 * what waits for you, what runs, then what is switched off. A project with nothing to say has no marks.
 * `setupProblem`: one of its own setup checks needs fixing.
 */
export function projectMarks(p: ProjectSummary, o: { setupProblem?: boolean } = {}): ProjectMark[] {
  const out: ProjectMark[] = [];
  if (p.signals.brokeMain) out.push({ tone: 'bad', text: 'Main is broken' });
  if (p.lastPollOk === false) out.push({ tone: 'bad', text: 'GitHub check failed' });
  const needs = needsYouCount(p);
  if (needs) out.push({ tone: 'you', text: needs === 1 ? '1 needs you' : `${needs} need you` });
  const agents = runningTasks(p);
  if (agents) out.push({ tone: 'agent', text: `${agents} running` });
  else if (p.signals.running) out.push({ tone: 'masna', text: 'Judging' });
  if (o.setupProblem) out.push({ tone: 'you', text: 'Setup unfinished' });
  if (p.killed && p.mode === 'enforce') out.push({ tone: 'bad', text: 'Auto-merging stopped' });
  if (!p.pipeline) out.push({ tone: 'off', text: 'Tasks off' });
  return out;
}

/** When each project last changed: the newest of its tasks and of what the engine tracks for it. */
export function lastActivity(sources: { project: string; tasks: { updatedAt: string }[]; view: { items: { updatedAt: string }[] } }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of sources) {
    const newest = [...s.tasks, ...s.view.items].reduce<string | null>((at, r) => (at === null || r.updatedAt > at ? r.updatedAt : at), null);
    if (newest) out[s.project] = newest;
  }
  return out;
}

/** The rows a list with room for `limit` shows, and how many it holds back until it is opened. */
export function shownProjects<T>(sorted: T[], limit: number | undefined, open: boolean): { rows: T[]; more: number } {
  if (limit === undefined || open || sorted.length <= limit) return { rows: sorted, more: 0 };
  return { rows: sorted.slice(0, limit), more: sorted.length - limit };
}
