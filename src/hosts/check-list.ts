// The checks on a commit as the task page lists them: check runs and legacy statuses together, without
// the factory's own gate check, and only the newest run of each name (re-runs replace older results).

import { GATE_CHECK } from '../config.ts';
import type { CheckState } from '../api/types.ts';

export interface RunLike {
  name: string;
  status: string;
  conclusion: string | null;
  id?: number;
}
export interface StatusLike {
  context: string;
  state: string;
}

function runState(r: RunLike): CheckState {
  if (r.status !== 'completed' || !r.conclusion) return 'pending';
  if (r.conclusion === 'success') return 'success';
  if (r.conclusion === 'neutral' || r.conclusion === 'skipped') return 'neutral';
  return 'failure';
}

export function checkList(runs: RunLike[], statuses: StatusLike[]): { name: string; state: CheckState }[] {
  const newest = new Map<string, RunLike>();
  for (const r of runs) {
    if (r.name === GATE_CHECK) continue;
    const had = newest.get(r.name);
    if (!had || (r.id ?? 0) > (had.id ?? 0)) newest.set(r.name, r);
  }
  const out = [...newest.values()].map((r) => ({ name: r.name, state: runState(r) }));
  const seen = new Set<string>();
  for (const s of statuses) {
    if (s.context === GATE_CHECK || seen.has(s.context)) continue;
    seen.add(s.context);
    out.push({ name: s.context, state: s.state === 'success' ? 'success' : s.state === 'pending' ? 'pending' : 'failure' });
  }
  return out;
}
