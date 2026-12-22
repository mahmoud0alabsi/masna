// A task runs its steps one after another. A run that never ended but has a later run after it was cut
// off (the factory stopped or restarted), so it must not read as still running.

import type { AgentRun } from './types.ts';

export function settleRuns(runs: AgentRun[]): AgentRun[] {
  const byId = [...runs].sort((a, b) => a.id - b.id);
  return runs.map((r) => {
    if (r.endedAt) return r;
    const next = byId.find((x) => x.taskId === r.taskId && x.id > r.id);
    return next ? { ...r, endedAt: next.startedAt, ok: false, exitCode: null, summary: 'Stopped before it finished.', stopped: true } : r;
  });
}
