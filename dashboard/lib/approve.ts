// Which PRs a person can approve and merge from the dashboard. The engine checks all of this again
// (and more) when the request arrives; this only decides which buttons to show.

import type { CiState } from '@api/types.ts';

export interface Approvable {
  open: boolean;
  verdict: string;
  ci: CiState;
}

/** Null when the PR can be approved here, or a short reason it cannot. */
export function approveBlocked(p: Approvable): string | null {
  if (!p.open) return 'This PR is no longer open.';
  if (p.verdict !== 'needs_human' && p.verdict !== 'would_auto_merge') return 'The gate does not let this PR merge yet.';
  if (p.ci === 'failing') return 'CI is failing.';
  if (p.ci !== 'passing') return 'Waiting for CI to pass.';
  return null;
}
