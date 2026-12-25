// The Runs tab: every run with a readable name, cut into the same rounds as the timeline, with totals.

import type { TaskDetail } from '@api/types.ts';
import { timelineGroups } from './timeline.ts';

type Run = TaskDetail['runs'][number];

const NAMES: Record<string, string> = { plan: 'Plan', build: 'Build', test: 'Tests', review: 'Review', fix: 'Fix', install: 'Install', ci: 'Local CI', visual: 'Screenshots', challenge: 'Challenge' };
const WITH: Record<string, string> = { 'claude-code': 'Claude Code', claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', docker: 'Docker', act: 'act' };
/** Steps an agent does; the rest are the factory's own checks. */
const AGENT_ROLES = new Set(['plan', 'tests', 'build', 'review', 'fix', 'challenge']);

export const runName = (r: Run) => NAMES[r.role === 'test' && r.runner === 'act' ? 'ci' : r.role] ?? r.role;
export const isAgentStep = (r: Run) => AGENT_ROLES.has(r.role);
/** "OpenCode · deepseek-v4.1-flash-free": who ran it, and with which model. */
export const ranWith = (r: Run) => [WITH[r.runner] ?? r.runner, r.usage?.model?.replace(/^opencode\//, '').replace(/^claude-/, '')].filter(Boolean).join(' · ');

export function runMs(r: Run, now: number): number | null {
  if (r.stopped) return null;
  const ms = (r.endedAt ? Date.parse(r.endedAt) : now) - Date.parse(r.startedAt);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

export function runTotals(runs: Run[], now: number): { agentMs: number; agentRuns: number; checkMs: number; checkRuns: number } {
  const out = { agentMs: 0, agentRuns: 0, checkMs: 0, checkRuns: 0 };
  for (const r of runs) {
    const ms = runMs(r, now) ?? 0;
    if (isAgentStep(r)) {
      out.agentRuns += 1;
      out.agentMs += ms;
    } else {
      out.checkRuns += 1;
      out.checkMs += ms;
    }
  }
  return out;
}

/** Runs in the order they happened, under the timeline round they started in. */
export function runRounds(runs: Run[], history: TaskDetail['history']): { title: string; startAt: string; runs: Run[] }[] {
  const rounds = timelineGroups(history).map((g) => ({ title: g.title, startAt: g.startAt, runs: [] as Run[] }));
  if (!rounds.length) rounds.push({ title: 'Runs', startAt: runs[0]?.startedAt ?? '', runs: [] });
  for (const r of [...runs].sort((a, b) => a.id - b.id)) {
    let at = rounds[0];
    // A finished step stands on the timeline where it ended, so that is what places it.
    for (const g of rounds) if (Date.parse(g.startAt) <= Date.parse(r.endedAt ?? r.startedAt)) at = g;
    at.runs.push(r);
  }
  return rounds.filter((g) => g.runs.length);
}
