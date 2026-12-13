// Branch rules must match the enforce style before the factory acts on a verdict.

import { GATE_CHECK, type EnforceIdentity, type EnforceStyle } from '../config.ts';

export interface BranchRules {
  requiredChecks: { context: string; appId?: number | null }[];
  /** Required approving reviews; 0 = off. */
  requiredReviews: number;
  /** Branches must be up to date before merging. */
  strict: boolean;
  mergeQueue: boolean;
  allowAutoMerge: boolean;
  /** False when classic protection could not be read (the identity lacks Administration: read). */
  readable: { classic: boolean };
}

/**
 * What a person must change on GitHub; empty when the rules fit the style.
 * `allowUnprotected` (testing only, gate style only): accept a branch GitHub will not let you protect,
 * such as a private repo on a free plan. The factory still judges, posts its check and merges only the
 * commit it checked, but nothing stops a person merging around it.
 */
export function protectionProblems(style: EnforceStyle, identity: EnforceIdentity, appId: number | null, r: BranchRules, o: { allowUnprotected?: boolean } = {}): string[] {
  if (o.allowUnprotected && style === 'gate') return [];
  const out: string[] = [];
  const check = r.requiredChecks.find((c) => c.context === GATE_CHECK);
  if (!check) out.push(`Require the status check ${GATE_CHECK} on the default branch.`);
  else if (style === 'gate' && identity === 'app' && (appId === null || check.appId !== appId)) {
    out.push(`Set the required check ${GATE_CHECK} to accept results only from the factory's GitHub App, so nothing else can pass it.`);
  }
  if (style === 'gate') {
    if (r.requiredReviews > 0) out.push('Turn off required reviews: in gate style the factory\'s check decides who must approve.');
    if (!r.strict && !r.mergeQueue) out.push('Require branches to be up to date before merging (or turn on a merge queue), so what lands is what was judged.');
  } else {
    if (r.requiredReviews < 1) out.push('Require at least one approving review: reviews style keeps GitHub\'s reviews.');
    if (!r.allowAutoMerge) out.push('Turn on "Allow auto-merge" in the repository settings.');
  }
  return out;
}
