// Specialist reviewers: each is the read-only reviewer told to look for one kind of problem. The
// repo's policy, read from the default branch, says which run for a change, by its risk tier or the
// paths it touches. They only add findings, so they can make a change harder to merge, never easier.

import { evaluateDeterministic, matches, type Policy } from '../policy.ts';
import type { PullRequestFacts } from '../types.ts';
import { BUILTIN_LENSES } from '../lens-names.ts';

export interface Lens {
  /** As the policy names it. */
  id: string;
  /** As a person reads it beside a finding. */
  name: string;
  /** What it looks for, in the reviewer's prompt. */
  focus: string;
}

/** The specialists for a change to `files` of `lines` changed lines, each once. */
export function lensesFor(policy: Policy, files: string[], lines: number): Lens[] {
  const { byTier, byPath, custom } = policy.reviewLenses;
  const facts = { files: files.map((path) => ({ path, status: 'modified', additions: 0, deletions: 0 })), additions: lines, deletions: 0 } as unknown as PullRequestFacts;
  const ids = new Set([
    ...(byTier[evaluateDeterministic(policy, facts).tier] ?? []),
    ...byPath.filter((r) => files.some((f) => matches([r.glob], f))).flatMap((r) => r.lenses),
  ]);
  return [...ids].map((id) => ({ id, ...(BUILTIN_LENSES[id] ?? { name: id, focus: custom[id] }) }));
}
