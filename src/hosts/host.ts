// Git host abstraction. GitHub is the first implementation; GitLab/Bitbucket
// can be added behind the same interface. Phase 0 is strictly READ-ONLY:
// nothing here writes to the host.

import type { PullRequestFacts, Review } from '../types.ts';

export interface PullRequestSummary {
  number: number;
  title: string;
  state: 'open' | 'merged' | 'closed';
  mergedAt?: string;
  body?: string;
  headSha?: string;
}

/** A failing CI check, as the PR page explains it. */
export interface FailingCheck {
  name: string;
  /** The job step that failed (GitHub Actions only). */
  step?: string;
  /** The first error lines of that step's log, or the check's own summary. */
  error?: string;
  url?: string;
  /** The end of the failed step's log, when asked for (the CI fix agent reads it). */
  log?: string;
}

export interface GitHost {
  getDefaultBranch(): Promise<string>;
  getPullRequest(number: number): Promise<PullRequestFacts>;
  /** Whether GitHub can merge the PR into its base: false when it conflicts, null while GitHub is still working it out; optional. */
  mergeable?(number: number): Promise<boolean | null>;
  /** Unified diff of the PR, truncated to maxBytes. */
  getDiff(number: number, maxBytes: number): Promise<{ diff: string; truncated: boolean }>;
  /** File content at a ref, or null if the file does not exist. */
  readFile(ref: string, path: string): Promise<string | null>;
  listPullRequests(state: 'open' | 'merged', limit: number): Promise<PullRequestSummary[]>;
  getReviews(number: number): Promise<Review[]>;
  /** Each check on a commit (runs and statuses, newest per name, without the gate's own); optional. */
  listChecks?(sha: string): Promise<{ name: string; state: 'success' | 'failure' | 'pending' | 'neutral' }[]>;
  /** The failing checks on a commit, each with the step that failed and its first error line where the log can be read; optional. */
  failingChecks?(sha: string, opts?: { logLines?: number }): Promise<FailingCheck[]>;
}
