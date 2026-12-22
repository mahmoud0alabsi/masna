// Outcome tracking: what actually happened to each PR the gate judged.
// This is the ground truth the gate is calibrated against.

import type { GitHost, PullRequestSummary } from './hosts/host.ts';
import type { Ledger, Outcome, StoredDecision } from './ledger.ts';
import { TIERS, type Tier } from './types.ts';

/** Finds the PR that reverted `pr`, using GitHub's default revert title/body conventions. */
export function findRevert(pr: { number: number; title: string }, merged: PullRequestSummary[]): number | undefined {
  const revertTitle = `Revert "${pr.title}"`;
  const hit = merged.find(
    (m) =>
      m.number !== pr.number &&
      (m.title === revertTitle ||
        (/^revert\b/i.test(m.title) && new RegExp(`(^|[^0-9])#${pr.number}([^0-9]|$)`).test(m.body ?? ''))),
  );
  return hit?.number;
}

/** Records the current outcome of one PR. `merged` is a recent merged-PR list used for revert detection. */
export async function syncOne(
  project: string,
  host: GitHost,
  ledger: Ledger,
  pr: { number: number; title: string },
  merged: PullRequestSummary[],
): Promise<Outcome> {
  const reviews = await host.getReviews(pr.number);
  const m = merged.find((x) => x.number === pr.number);
  let state: Outcome['state'] = m ? 'merged' : 'open';
  // GitHub's list of merged PRs can trail the PR itself by a few seconds.
  const own = m ? null : await host.getPullRequest(pr.number);
  if (own) state = own.state;
  const revertPr = state === 'merged' ? findRevert(pr, merged) : undefined;
  const outcome: Outcome = {
    project,
    prNumber: pr.number,
    state,
    mergedAt: m?.mergedAt ?? own?.mergedAt,
    approvals: reviews.filter((r) => r.state === 'APPROVED').length,
    changesRequested: reviews.filter((r) => r.state === 'CHANGES_REQUESTED').length,
    reverted: revertPr !== undefined,
    revertPr,
  };
  await ledger.recordOutcome(outcome);
  return outcome;
}

export async function syncOutcomes(project: string, host: GitHost, ledger: Ledger, opts: { lookback?: number } = {}) {
  const decisions = await ledger.latestDecisions(project);
  const merged = await host.listPullRequests('merged', opts.lookback ?? 300);
  for (const d of decisions) await syncOne(project, host, ledger, { number: d.prNumber, title: d.title }, merged);
  return { updated: decisions.length };
}

// ---------------------------------------------------------------------------
// Calibration report and graduation check

export const GRADUATION = { minSettled: 30, maxReverts: 0, maxObjectionRate: 0.015 };

export interface TierStats {
  tier: Tier;
  wouldAutoMerge: number;
  settled: number; // would_auto_merge decisions whose PR has merged
  objections: number; // humans requested changes
  reverts: number;
  objectionRate: number;
  graduates: boolean;
  why: string;
}

export interface ProjectReport {
  project: string;
  decisions: number;
  byVerdict: Record<string, number>;
  tiers: TierStats[];
  /** PRs the gate sent to a human that merged with no requested changes: candidates to automate. */
  missedAutomation: number;
  mergedNeedsHuman: number;
}

export interface ReportOptions {
  /** Per tier, count only decisions made after this time (the tier's last drop-back). */
  since?: Partial<Record<Tier, string>>;
  /** PRs the factory merged by itself: their reverts count, but nobody reviewed them, so they are not "settled". */
  autoMerged?: Set<number>;
}

export function buildReport(project: string, decisions: StoredDecision[], outcomes: Map<string, Outcome>, opts: ReportOptions = {}): ProjectReport {
  const byVerdict: Record<string, number> = {};
  for (const d of decisions) byVerdict[d.verdict] = (byVerdict[d.verdict] ?? 0) + 1;

  const tiers: TierStats[] = TIERS.filter((t) => t !== 'high').map((tier) => {
    const since = opts.since?.[tier];
    const auto = opts.autoMerged ?? new Set<number>();
    const would = decisions.filter((d) => d.verdict === 'would_auto_merge' && d.finalTier === tier && (!since || d.createdAt > since));
    const mergedOutcomes = would
      .map((d) => outcomes.get(`${d.project}#${d.prNumber}`))
      .filter((o): o is Outcome => o?.state === 'merged');
    const settled = mergedOutcomes.filter((o) => !auto.has(o.prNumber));
    const objections = settled.filter((o) => o.changesRequested > 0).length;
    const reverts = mergedOutcomes.filter((o) => o.reverted).length;
    const objectionRate = settled.length ? objections / settled.length : 0;
    let why: string;
    let graduates = false;
    if (settled.length < GRADUATION.minSettled) why = `needs ≥${GRADUATION.minSettled} settled PRs (has ${settled.length})`;
    else if (reverts > GRADUATION.maxReverts) why = `${reverts} would-auto-merge PR(s) were reverted`;
    else if (objectionRate > GRADUATION.maxObjectionRate)
      why = `objection rate ${(objectionRate * 100).toFixed(1)}% > ${GRADUATION.maxObjectionRate * 100}%`;
    else {
      graduates = true;
      why = 'meets graduation criteria; a human decides whether to enforce';
    }
    return { tier, wouldAutoMerge: would.length, settled: settled.length, objections, reverts, objectionRate, graduates, why };
  });

  const needsHuman = decisions.filter((d) => d.verdict === 'needs_human');
  const mergedNeedsHuman = needsHuman.filter((d) => outcomes.get(`${d.project}#${d.prNumber}`)?.state === 'merged');
  const missedAutomation = mergedNeedsHuman.filter((d) => {
    const o = outcomes.get(`${d.project}#${d.prNumber}`)!;
    return o.changesRequested === 0 && !o.reverted;
  }).length;

  return { project, decisions: decisions.length, byVerdict, tiers, missedAutomation, mergedNeedsHuman: mergedNeedsHuman.length };
}
