// Which PRs a person can approve and merge from the dashboard. The engine checks all of this again
// (and more) when the request arrives; this only decides which buttons to show.

import type { CiState } from '@api/types.ts';

export interface Approvable {
  open: boolean;
  verdict: string;
  ci: CiState;
  /** The project lists no CI, so a person's approval is the only check. */
  ciUnlisted?: boolean;
}

/** Null when the PR can be approved here, or a short reason it cannot. */
export function approveBlocked(p: Approvable): string | null {
  if (!p.open) return 'This PR is no longer open.';
  if (p.verdict !== 'needs_human' && p.verdict !== 'would_auto_merge') return 'The gate does not let this PR merge yet.';
  if (p.ci === 'failing') return 'CI is failing.';
  if (p.ci !== 'passing' && !(p.ciUnlisted && p.ci === null)) return 'Waiting for CI to pass.';
  return null;
}

export interface MergeOffer {
  /** Approve and merge right here, or go and review it on GitHub. */
  kind: 'here' | 'github';
  /** Why the button is off for now; null when it can be pressed. */
  blocked: string | null;
  /** One line beside the button: when it turns on, or why merging here is off. */
  hint: string | null;
}

/** The one thing to offer on an open PR that waits for a person; null when there is nothing to press. */
export function mergeOffer(p: Approvable & { mayMerge: boolean; mergeBlocked: string | null; approvedBy: string | null; needsPerson: boolean; onGitHub: boolean }): MergeOffer | null {
  const mergeable = p.open && (p.verdict === 'needs_human' || p.verdict === 'would_auto_merge');
  if (p.mayMerge && !p.mergeBlocked && !p.approvedBy && mergeable) {
    const blocked = approveBlocked(p);
    const noCi = p.ciUnlisted ? 'No CI is listed for this project, so only your review and Masna’s own test run stand behind this merge' : null;
    return { kind: 'here', blocked, hint: blocked === 'CI is failing.' ? 'Turns on once CI passes' : (blocked ?? noCi) };
  }
  if (p.onGitHub && p.open && p.needsPerson && !p.approvedBy) {
    const why = p.mergeBlocked?.replace(/\.$/, '').replace(/^./, (c) => c.toLowerCase());
    return { kind: 'github', blocked: null, hint: why ? `Merging from here is off: ${why}` : null };
  }
  return null;
}
