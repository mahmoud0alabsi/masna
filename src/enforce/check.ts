// The required check, decided from the gate's verdict, the project's listed CI and
// the reviews. Pure functions: the enforcer gathers the inputs and posts the result.

import picomatch from 'picomatch';
import { GATE_CHECK } from '../names.ts';
import type { GateDecision } from '../gate.ts';
import type { Policy } from '../policy.ts';
import { publicName } from '../tasks/approvals.ts';
import { ownersFor, type OwnerRule } from './codeowners.ts';

export interface CheckRunInfo {
  name: string;
  status: 'queued' | 'in_progress' | 'completed';
  conclusion?: string | null;
  id?: number;
  appId?: number;
  detailsUrl?: string;
}

export interface StatusInfo {
  context: string;
  state: 'success' | 'pending' | 'failure' | 'error';
}

export interface CiState {
  state: 'success' | 'pending' | 'failure';
  missing: string[];
  failed: string[];
  /**
   * No CI is listed for the project: never green, since nothing would wait for CI to register, so only
   * a person can pass the PR. `failed` and `missing` then name the reported checks that fail or still run.
   */
  unlisted?: boolean;
}

/** Green only when every listed check succeeded; a listed check not reported yet is pending. */
export function ciState(ciChecks: string[], runs: CheckRunInfo[], statuses: StatusInfo[], pins: Record<string, number> = {}): CiState {
  if (!ciChecks.length) return unlistedState(runs, statuses);
  const missing: string[] = [];
  const failed: string[] = [];
  let pending = false;
  for (const name of ciChecks.filter((n) => n !== GATE_CHECK)) {
    // A check the branch rules pin to an app counts only from that app (a status has no app, so it never does).
    const pin = pins[name];
    const run = runs.filter((r) => r.name === name && (pin === undefined || r.appId === pin)).sort((a, b) => (a.id ?? 0) - (b.id ?? 0)).at(-1);
    const status = pin === undefined ? statuses.find((s) => s.context === name) : undefined; // the API lists the latest first
    if (!run && !status) {
      missing.push(name);
      continue;
    }
    const results: ('success' | 'pending' | 'failure')[] = [];
    if (run) results.push(run.status !== 'completed' ? 'pending' : ['success', 'neutral', 'skipped'].includes(run.conclusion ?? '') ? 'success' : 'failure');
    if (status) results.push(status.state === 'success' ? 'success' : status.state === 'pending' ? 'pending' : 'failure');
    if (results.includes('failure')) failed.push(name);
    else if (results.includes('pending')) pending = true;
  }
  if (ciChecks.includes(GATE_CHECK)) missing.push(GATE_CHECK);
  const state = failed.length ? 'failure' : pending || missing.length ? 'pending' : 'success';
  return { state, missing, failed };
}

function unlistedState(runs: CheckRunInfo[], statuses: StatusInfo[]): CiState {
  const latest = new Map<string, CheckRunInfo>();
  for (const r of [...runs].sort((a, b) => (a.id ?? 0) - (b.id ?? 0))) latest.set(r.name, r);
  const failed = new Set<string>();
  const running = new Set<string>();
  for (const r of latest.values()) {
    if (r.status !== 'completed') running.add(r.name);
    else if (!['success', 'neutral', 'skipped'].includes(r.conclusion ?? '')) failed.add(r.name);
  }
  const seen = new Set<string>();
  for (const s of statuses) {
    if (seen.has(s.context)) continue; // the API lists the latest first
    seen.add(s.context);
    if (s.state === 'pending') running.add(s.context);
    else if (s.state !== 'success') failed.add(s.context);
  }
  failed.delete(GATE_CHECK);
  running.delete(GATE_CHECK);
  return { state: failed.size ? 'failure' : 'pending', missing: [...running], failed: [...failed], unlisted: true };
}

export interface ReviewInfo {
  user: string;
  state: string;
  commitId?: string;
  submittedAt: string;
  isBot?: boolean;
}

export interface ApprovalInput {
  reviews: ReviewInfo[];
  headSha: string;
  author: string;
  factoryLogin: string;
  /** Logins with write access, resolved by the caller. */
  writers: Set<string>;
  /** Each inner list: any one of these people must approve. Teams already expanded. */
  required: string[][];
  /** The head is a factory-made update-branch commit whose first parent is `from`. */
  factoryUpdate?: { from: string };
  /**
   * The person approved this head in the dashboard (bound to headSha by the caller). It counts like a
   * review, and fills an owner group when `login` is in it. GitHub never lets a solo developer review
   * their own PR, so this is how they approve one.
   */
  dashboard?: { by: string; login?: string };
}

export interface ApprovalState {
  approved: boolean;
  changesRequestedBy: string[];
  missing: string[][];
  approvers: string[];
}

const lc = (s: string) => s.toLowerCase();

export function approvalState(i: ApprovalInput): ApprovalState {
  const writers = new Set([...i.writers].map(lc));
  const excluded = new Set([lc(i.author), lc(i.factoryLogin)]);
  // GitHub's rule: a person's state is their latest approve / request-changes / dismissed review.
  const latest = new Map<string, ReviewInfo>();
  for (const r of [...i.reviews].sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))) {
    const who = lc(r.user);
    if (r.isBot || who.endsWith('[bot]') || excluded.has(who) || !writers.has(who)) continue;
    if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state)) latest.set(who, r);
  }
  const current = (sha?: string) => sha === i.headSha || (i.factoryUpdate !== undefined && sha === i.factoryUpdate.from);
  const approvers = [...latest].filter(([, r]) => r.state === 'APPROVED' && current(r.commitId)).map(([who]) => who);
  const changesRequestedBy = [...latest].filter(([, r]) => r.state === 'CHANGES_REQUESTED').map(([who]) => who);
  const counted = i.dashboard?.login ? [...approvers, lc(i.dashboard.login)] : approvers;
  const missing = i.required.filter((group) => !group.some((g) => counted.includes(lc(g))));
  if (i.dashboard) approvers.push(`${publicName(i.dashboard.by, i.dashboard.login)} in the dashboard`);
  return { approved: approvers.length > 0 && !missing.length && !changesRequestedBy.length, changesRequestedBy, missing, approvers };
}

/** Who must approve the touched paths: policy approval rules (as GitHub logins) plus CODEOWNERS. */
export function requiredGroups(policy: Policy, codeowners: OwnerRule[] | null, paths: string[]): string[][] {
  const groups: string[][] = [];
  for (const rule of policy.approvals) {
    const hit = paths.some((p) => rule.paths.some((g) => matchGlob(g, p)));
    if (hit) groups.push(rule.approvers.map((k) => lc(policy.people[k]?.github ?? k)));
  }
  if (codeowners) for (const g of ownersFor(codeowners, paths)) groups.push(g);
  return groups;
}

const globCache = new Map<string, (p: string) => boolean>();
function matchGlob(glob: string, path: string): boolean {
  let m = globCache.get(glob);
  if (!m) globCache.set(glob, (m = picomatch(glob, { dot: true })));
  return m(path);
}

export interface CheckInput {
  decision: GateDecision;
  ci: CiState;
  approval: ApprovalState;
  /** The decision's tier is switched on (and the policy allows it). */
  tierOn: boolean;
  killed: boolean;
  intoDefault: boolean;
  /** Branch rules match the enforce style. */
  rulesOk: boolean;
  /** The PR is a revert the factory opened of its own merge that broke the default branch, at the head it pushed. */
  verifiedRevert?: boolean;
  /** A revert the factory opened for a person to merge: never merged through a tier. */
  heldRevert?: boolean;
}

export interface CheckResult {
  state: 'success' | 'pending' | 'failure';
  title: string;
  summary: string;
  /** Passed without a person: the factory may merge (gate) or arm auto-merge (reviews). */
  auto: boolean;
}

const people = (groups: string[][]) => groups.map((g) => g.join(' or ')).join(', and ');

export function computeCheck(i: CheckInput): CheckResult {
  const d = i.decision;
  const reasons = d.reasons.map((r) => `- ${r}`).join('\n');
  const verdictLine = `Gate verdict: ${d.verdict.replaceAll('_', ' ')} (${d.finalTier} risk) at ${d.headSha.slice(0, 8)}, policy ${d.policyHash}.`;
  const out = (state: CheckResult['state'], title: string, extra = '', auto = false): CheckResult => ({
    state,
    title,
    summary: [verdictLine, extra, reasons].filter(Boolean).join('\n\n'),
    auto,
  });

  if (i.ci.state === 'failure') return out('failure', `CI failing: ${i.ci.failed.join(', ')}`, `Failing: ${i.ci.failed.join(', ')}. Listed CI checks must pass before anything merges.`);
  // With no CI listed nothing says which checks to wait for, so nothing passes without a person.
  const unlisted = i.ci.unlisted === true;
  if (unlisted && i.ci.missing.length) return out('pending', `waiting for CI: ${i.ci.missing.join(', ')} still running`);
  if (!unlisted && i.ci.state === 'pending') return out('pending', `waiting for CI${i.ci.missing.length ? `: ${i.ci.missing.join(', ')} not reported yet` : ''}`);
  if (d.verdict === 'not_ready' || d.facts.isDraft) return out('pending', 'draft: not ready');
  if (!i.intoDefault) return out('pending', 'not into the branch Masna merges into: it does not act on it');
  if (i.approval.changesRequestedBy.length) return out('pending', `changes requested by ${i.approval.changesRequestedBy.join(', ')}`);
  // A verified revert puts the branch back where it passed: no tier needed, everything else still applies.
  if (i.verifiedRevert && !unlisted && !i.killed && i.rulesOk && !i.approval.missing.length) {
    return out('success', 'auto-merge: verified revert of a merge that broke the default branch', '', true);
  }
  // An auto tier never skips the owners of a path (policy approval rules, CODEOWNERS).
  if (d.verdict === 'would_auto_merge' && !unlisted && i.tierOn && !i.heldRevert && !i.killed && i.rulesOk && !i.approval.missing.length) {
    return out('success', `auto-merge: ${d.finalTier} risk, tier enabled`, '', true);
  }
  if (i.approval.approved) return out('success', `approved by ${i.approval.approvers.join(', ')}`);
  const noCi = unlisted
    ? 'No CI is listed for this project, so Masna never merges on its own: a person has to approve. To list it: masna project set <project> --ci-check NAME'
    : '';
  const why = noCi
    ? noCi
    : i.heldRevert
    ? 'This is a revert Masna opened for a person to merge: it never merges it on its own.'
    : i.killed
    ? 'The kill switch is on: every PR needs a person.'
    : !i.rulesOk
      ? 'Branch protection does not match the enforce style: every PR needs a person until it is fixed (see masna doctor).'
      : d.verdict === 'would_auto_merge' && !i.tierOn
        ? `The ${d.finalTier} tier is not switched on for auto-merge.`
        : d.verdict === 'would_auto_merge' && i.approval.missing.length
          ? 'These paths have owners (policy approval rules or CODEOWNERS): they approve even in an auto tier.'
          : '';
  if (i.approval.missing.length) return out('pending', `needs approval from ${people(i.approval.missing)}`, why);
  // GitHub shows a pending check with a spinner; say plainly that it waits for a person, not a stuck workflow.
  const waits = 'This check stays in progress until a person approves the PR in Masna (Approve and merge on its PR page). It is not a stuck workflow.';
  return out('pending', `waiting for your approval in Masna${unlisted ? ' (no CI listed)' : ''}`, [why, waits].filter(Boolean).join('\n\n'));
}
