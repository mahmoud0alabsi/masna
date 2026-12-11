import { GATE_CHECK } from '../config.ts';
import type { CheckRunInfo, StatusInfo } from '../enforce/check.ts';

/** One check's result on one commit. `none`: no result to go by (never ran, cancelled, skipped). */
export interface CheckResultOn {
  state: 'success' | 'failure' | 'pending' | 'none';
  url?: string;
  actionsRunId?: number;
}

export interface Results {
  runs: CheckRunInfo[];
  statuses: StatusInfo[];
}

export interface Blame {
  verdict: 'clean' | 'pending' | 'failing' | 'cannot_tell';
  check?: string;
  url?: string;
  actionsRunId?: number;
}

const ACTIONS_RUN = /\/actions\/runs\/(\d+)(?:\/|$)/;

export function checkOn(name: string, runs: CheckRunInfo[], statuses: StatusInfo[]): CheckResultOn {
  const mine = runs.filter((r) => r.name === name).sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  const latest = mine[mine.length - 1];
  if (latest) {
    const url = latest.detailsUrl;
    const m = url ? ACTIONS_RUN.exec(url) : null;
    const extra = { ...(url ? { url } : {}), ...(m ? { actionsRunId: Number(m[1]) } : {}) };
    if (latest.status !== 'completed') return { state: 'pending', ...extra };
    const c = latest.conclusion ?? '';
    if (c === 'failure' || c === 'timed_out') return { state: 'failure', ...extra };
    if (c === 'success' || c === 'neutral') return { state: 'success', ...extra };
    return { state: 'none', ...extra };
  }
  const s = statuses.find((x) => x.context === name);
  if (!s) return { state: 'none' };
  if (s.state === 'failure' || s.state === 'error') return { state: 'failure' };
  return { state: s.state };
}

/** The checks that count: the project's listed CI, else every check except the factory's own. */
export function watchedNames(ciChecks: string[], runs: CheckRunInfo[], statuses: StatusInfo[]): string[] {
  if (ciChecks.length) return [...ciChecks];
  const names = [...runs.map((r) => r.name), ...statuses.map((s) => s.context)].filter((n) => n !== GATE_CHECK);
  return [...new Set(names)];
}

/** Whether the merge commit broke a check that passed on the commit before it. */
export function blame(names: string[], merge: Results, before: Results): Blame {
  let pending = false;
  let unsure = false;
  for (const name of names) {
    const after = checkOn(name, merge.runs, merge.statuses);
    if (after.state === 'pending') pending = true;
    if (after.state !== 'failure') continue;
    const was = checkOn(name, before.runs, before.statuses);
    if (was.state === 'success') {
      return { verdict: 'failing', check: name, ...(after.url ? { url: after.url } : {}), ...(after.actionsRunId ? { actionsRunId: after.actionsRunId } : {}) };
    }
    unsure = true;
  }
  if (pending) return { verdict: 'pending' };
  if (unsure) return { verdict: 'cannot_tell' };
  return { verdict: 'clean' };
}
