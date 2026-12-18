// Core domain types shared by every part of the factory.

/** Risk tiers, ordered from least to most risky. */
export const TIERS = ['low', 'medium', 'high'] as const;
export type Tier = (typeof TIERS)[number];

export function tierRank(t: Tier): number {
  return TIERS.indexOf(t);
}

/** Strictest-wins: returns the riskiest of the given tiers. */
export function maxTier(...tiers: Tier[]): Tier {
  return tiers.reduce((a, b) => (tierRank(b) > tierRank(a) ? b : a), 'low' as Tier);
}

export function nextTier(t: Tier): Tier {
  return TIERS[Math.min(tierRank(t) + 1, TIERS.length - 1)];
}

export function isTier(v: unknown): v is Tier {
  return typeof v === 'string' && (TIERS as readonly string[]).includes(v);
}

export type ChecksState = 'success' | 'pending' | 'failure' | 'none';

export interface ChangedFile {
  path: string;
  previousPath?: string;
  status: string; // added | modified | removed | renamed | ...
  additions: number;
  deletions: number;
}

/** Everything the gate knows about a PR. Collected with no LLM involved. */
export interface PullRequestFacts {
  host: string;
  repo: string;
  number: number;
  url: string;
  title: string;
  author: string;
  authorIsBot: boolean;
  isDraft: boolean;
  state: 'open' | 'merged' | 'closed';
  baseRef: string;
  baseSha: string;
  headSha: string;
  /** The PR's branch, and the repository it lives in (owner/name; another one for a fork). */
  headRef?: string;
  headRepo?: string;
  mergeCommitSha?: string;
  createdAt: string;
  mergedAt?: string;
  labels: string[];
  files: ChangedFile[];
  additions: number;
  deletions: number;
  checks: ChecksState;
}

export interface Review {
  user: string;
  state: string; // APPROVED | CHANGES_REQUESTED | COMMENTED | DISMISSED
  submittedAt: string;
  commitId?: string;
}

export type Verdict =
  | 'would_auto_merge' // policy allows merge with no human (observe mode: not acted on)
  | 'needs_human' // a person must review
  | 'blocked' // CI failing or other hard stop
  | 'pending' // waiting on CI; re-evaluate later
  | 'not_ready'; // draft or closed without merge

export interface LlmClassification {
  tier: Tier;
  summary: string;
  concerns: string[];
  model?: string;
  costUsd?: number;
  /** Tokens the API reported for this call (absent when the call failed before a response). */
  inputTokens?: number;
  outputTokens?: number;
  error?: string;
}

/** The last poll of a project (shown on the dashboard). */
export interface PollStatus {
  at: string;
  ok: boolean;
  error?: string;
  openPrs?: number;
}

/** One line of the in-memory activity list. */
export interface ActivityEntry {
  ts: string;
  project: string;
  pr: number;
  message: string;
}
