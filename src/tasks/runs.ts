// A task runs its steps one after another. A run that never ended but has a later run after it was cut
// off (the factory stopped or restarted), so it must not read as still running.

import type { AgentRun } from './types.ts';

export const STOPPED = 'Stopped before it finished.';

export function settleRuns(runs: AgentRun[]): AgentRun[] {
  const byId = [...runs].sort((a, b) => a.id - b.id);
  return runs.map((r) => {
    // Closed at the next start of the engine: it was cut off all the same.
    if (r.endedAt) return r.summary === STOPPED ? { ...r, stopped: true } : r;
    const next = byId.find((x) => x.taskId === r.taskId && x.id > r.id);
    return next ? { ...r, endedAt: next.startedAt, ok: false, exitCode: null, summary: STOPPED, stopped: true } : r;
  });
}
