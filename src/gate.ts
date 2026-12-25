// The merge gate. Agents (and people) propose; deterministic code decides.
//
// Steps:
//  1. Facts: collected from the git host, no LLM involved.
//  2. Policy: read from the project's default branch (or a local override), hashed.
//  3. Deterministic tier: path rules, size limits, path tripwires, and content
//     tripwires on the diff (test weakening, prompt injection) — escalate only.
//  4. Optional LLM classifier: can raise the tier, never lower it; fails closed.
//  5. Verdict: combine tier, policy auto_merge actions, CI state, draft/author rules.
//  6. Decision is bound to the head SHA and the policy hash, then written to the ledger.

import type { Classifier } from './classifiers/llm.ts';
import type { ProjectConfig } from './config.ts';
import type { SpendRow } from './cost/spend.ts';
import type { GitHost } from './hosts/host.ts';
import { evaluateContent, evaluateDeterministic, parsePolicy, policyHash, type DeterministicResult, type Policy } from './policy.ts';
import { maxTier, type LlmClassification, type PullRequestFacts, type Tier, type Verdict } from './types.ts';
import fs from 'node:fs';

export const MAX_DIFF_BYTES = 200_000;

export interface LoadedPolicy {
  policy: Policy;
  hash: string;
  source: string; // e.g. "repo:main:.masna/policy.yml@<sha>" or "local:/path"
}

export interface GateDecision {
  project: string;
  prNumber: number;
  headSha: string;
  baseSha: string;
  policyHash: string;
  policySource: string;
  mode: ProjectConfig['mode'];
  deterministicTier: Tier;
  llm?: LlmClassification;
  finalTier: Tier;
  verdict: Verdict;
  reasons: string[];
  tripwires: string[];
  facts: PullRequestFacts;
}

/** The repo has no policy file yet (as opposed to one that cannot be read). */
export class NoPolicyError extends Error {}

export async function loadPolicy(project: ProjectConfig, host: GitHost): Promise<LoadedPolicy> {
  if (project.localPolicy) {
    const text = fs.readFileSync(project.localPolicy, 'utf8');
    return { policy: parsePolicy(text), hash: policyHash(text), source: `local:${project.localPolicy}` };
  }
  // Always from the trusted default branch, never from the PR head.
  const branch = await host.getDefaultBranch();
  const text = await host.readFile(branch, project.policyPath);
  if (text === null) {
    throw new NoPolicyError(
      `project ${project.id}: no policy at ${project.policyPath} on ${branch}. ` +
        `Commit one (see examples/policy.yml) or set local_policy for a trial run.`,
    );
  }
  return { policy: parsePolicy(text), hash: policyHash(text), source: `repo:${branch}:${project.policyPath}` };
}

export function decideVerdict(
  policy: Policy,
  facts: PullRequestFacts,
  det: DeterministicResult,
  finalTier: Tier,
  llm?: LlmClassification,
): { verdict: Verdict; reasons: string[] } {
  const reasons = [...det.reasons];
  if (llm) {
    if (llm.error) reasons.push(`LLM classifier failed (fail closed → high): ${llm.error}`);
    else if (llm.tier !== det.tier && finalTier === llm.tier) reasons.push(`LLM raised tier ${det.tier}→${llm.tier}`);
    for (const c of llm.concerns) reasons.push(`LLM concern: ${c}`);
  }

  if (facts.state === 'closed') return { verdict: 'not_ready', reasons: [...reasons, 'PR closed without merge'] };
  if (facts.isDraft) return { verdict: 'not_ready', reasons: [...reasons, 'PR is a draft'] };

  if (det.tripwires.length) return { verdict: 'needs_human', reasons };
  if (policy.alwaysHumanAuthors.includes(facts.author)) {
    return { verdict: 'needs_human', reasons: [...reasons, `author ${facts.author} is in always_human_authors`] };
  }
  if (finalTier === 'high') return { verdict: 'needs_human', reasons: [...reasons, 'high tier always needs a human'] };
  if (policy.autoMerge[finalTier] !== 'auto') {
    return { verdict: 'needs_human', reasons: [...reasons, `policy: ${finalTier} tier → human`] };
  }

  // CI is a separate hard gate, independent of the risk tier.
  if (facts.checks === 'failure') return { verdict: 'blocked', reasons: [...reasons, 'CI checks failing'] };
  if (facts.checks === 'pending') return { verdict: 'pending', reasons: [...reasons, 'CI checks still running'] };
  if (facts.checks === 'none' && policy.requireChecks) {
    return { verdict: 'needs_human', reasons: [...reasons, 'no CI checks reported and require_checks is on'] };
  }
  return { verdict: 'would_auto_merge', reasons: [...reasons, `policy: ${finalTier} tier → auto, CI green`] };
}

export async function runGate(opts: {
  project: ProjectConfig;
  host: GitHost;
  prNumber: number;
  loaded: LoadedPolicy;
  classifier?: Classifier | null;
}): Promise<GateDecision> {
  const { project, host, prNumber, loaded, classifier } = opts;
  const facts = await host.getPullRequest(prNumber);
  const det = evaluateDeterministic(loaded.policy, facts, project.policyPath);

  // Content tripwires read the diff itself. Skipped when paths already force a human.
  let diff: { diff: string; truncated: boolean } | undefined;
  if (!det.tripwires.length) {
    diff = await host.getDiff(prNumber, MAX_DIFF_BYTES);
    const contentHits = evaluateContent(loaded.policy, diff.diff);
    if (contentHits.length) {
      det.tripwires.push(...contentHits);
      det.tier = 'high';
      for (const h of contentHits) det.reasons.push(`content tripwire ${h.tripwire} in ${h.path}: ${h.reason}`);
    }
    if (diff.truncated) det.reasons.push('diff truncated; content checks saw only the first part');
  }

  let llm: LlmClassification | undefined;
  // Skip the model when the answer cannot change: tripwires and high tier already need a human.
  if (loaded.policy.llm.enabled && classifier && det.tier !== 'high' && !det.tripwires.length && diff) {
    llm = await classifier.classify({ facts, diff: diff.diff, diffTruncated: diff.truncated, deterministicTier: det.tier });
  }
  const finalTier = llm ? maxTier(det.tier, llm.tier) : det.tier;
  const { verdict, reasons } = decideVerdict(loaded.policy, facts, det, finalTier, llm);

  return {
    project: project.id,
    prNumber,
    headSha: facts.headSha,
    baseSha: facts.baseSha,
    policyHash: loaded.hash,
    policySource: loaded.source,
    mode: project.mode,
    deterministicTier: det.tier,
    llm,
    finalTier,
    verdict,
    reasons,
    tripwires: det.tripwires.map((t) => `${t.tripwire}:${t.path}`),
    facts,
  };
}

/** The risk check's spend for this decision, or null when no risk check got a response (nothing paid). */
export function gateSpend(d: GateDecision): SpendRow | null {
  const l = d.llm;
  if (!l || (typeof l.inputTokens !== 'number' && typeof l.outputTokens !== 'number' && typeof l.costUsd !== 'number')) return null;
  return {
    project: d.project, prNumber: d.prNumber || null, source: 'risk_check', runner: 'anthropic-api', model: l.model ?? null,
    inputTokens: l.inputTokens ?? null, outputTokens: l.outputTokens ?? null, costUsd: l.costUsd ?? null,
  };
}
