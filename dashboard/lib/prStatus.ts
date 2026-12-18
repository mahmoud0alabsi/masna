// Where a pull request stands, in words a person can act on: a headline, why it is there, what has
// to be true before it merges, and what to do next. Pure, so each case is unit-tested; the PR page
// only draws it.

import type { CiState, ReasonItem } from '@api/types.ts';
import { reasonText } from './reasons.ts';

export type StatusTone = 'needs' | 'stuck' | 'done' | 'working' | 'idle';
export type CheckMark = 'ok' | 'bad' | 'wait' | 'none';
export type NextStep = { text: string; action?: 'files' | 'checks' | 'approve' | 'github' };

export interface PrStatus {
  tone: StatusTone;
  title: string;
  lead: string;
  /** Why the gate put it here, most specific first. */
  why: string[];
  /** The heading over `why`. */
  whyTitle: string;
  /** What has to be true before it can merge (open PRs only). */
  checks: { label: string; mark: CheckMark; text: string }[];
  next: NextStep[];
}

export interface PrStatusInput {
  verdict: string;
  tier: string;
  /** The risk the policy's rules gave before the AI check. */
  ruleTier: string;
  tripwires: string[];
  reasons: ReasonItem[];
  /** 'open', 'merged' or 'closed'; null when GitHub has not been read yet (taken as open). */
  state: string | null;
  ci: CiState;
  approvedBy: string | null;
  /** The person can approve and merge from the dashboard (allowed, and the project allows it). */
  canMerge: boolean;
  /** Why the project cannot merge from the dashboard, when it cannot. */
  mergeBlocked: string | null;
  files: { path: string }[];
}

const GENERAL = new Set(['start', 'policy-medium', 'policy-high', 'policy-human', 'auto', 'ci-failing', 'ci-running']);

/** The reasons, in plain words, most specific first; the rule that set the starting risk names the files it covers. */
export function whyList(p: Pick<PrStatusInput, 'reasons' | 'files' | 'ruleTier'>): string[] {
  const specific = p.reasons.filter((r) => !GENERAL.has(r.id));
  const start = p.reasons.find((r) => r.id === 'start');
  const policy = p.reasons.filter((r) => r.id === 'policy-medium' || r.id === 'policy-high' || r.id === 'policy-human');
  const out = specific.map(reasonText);
  if (start) {
    const files = p.files.length === 1 ? p.files[0].path : p.files.length > 1 ? `${p.files[0].path} and ${p.files.length - 1} more` : null;
    const rule = start.detail && start.detail !== 'default' ? start.detail : null;
    out.push(
      rule
        ? `${files ? `It changes ${files}, and` : 'Its files fall under'} the rule “${rule}”${files ? ' rates that' : ','} ${p.ruleTier} risk`
        : reasonText(start),
    );
  }
  out.push(...policy.map(reasonText));
  return [...new Set(out)];
}

function ciCheck(ci: CiState): PrStatus['checks'][number] {
  if (ci === 'passing') return { label: 'CI', mark: 'ok', text: 'Passing' };
  if (ci === 'failing') return { label: 'CI', mark: 'bad', text: 'Failing: fix it before this can merge' };
  if (ci === 'running') return { label: 'CI', mark: 'wait', text: 'Still running' };
  return { label: 'CI', mark: 'none', text: 'No checks reported yet' };
}

export function prStatus(p: PrStatusInput): PrStatus {
  const why = whyList(p);
  const tier = p.tier;
  const state = p.state ?? 'open';
  if (state === 'merged') {
    return {
      tone: 'done',
      title: 'Merged',
      lead: p.approvedBy ? `Merged after ${p.approvedBy} approved it.` : p.verdict === 'would_auto_merge' ? 'Merged on its own: low risk with green CI.' : 'Merged.',
      why: p.verdict === 'needs_human' ? why : [],
      whyTitle: 'Why it needed a person',
      checks: [],
      next: [],
    };
  }
  if (state === 'closed') return { tone: 'idle', title: 'Closed without merging', lead: 'Nothing more happens to this pull request.', why: [], whyTitle: 'Why', checks: [], next: [] };

  const ci = ciCheck(p.ci);
  if (p.approvedBy) {
    return { tone: 'working', title: 'Approved, merging', lead: `${p.approvedBy} approved it here; the factory merges it once GitHub allows.`, why: [], whyTitle: 'Why', checks: [ci], next: [] };
  }
  switch (p.verdict) {
    case 'needs_human': {
      const review = { label: 'Your review', mark: 'wait' as CheckMark, text: 'Not approved yet' };
      const next: NextStep[] = [];
      if (p.ci === 'failing') next.push({ text: 'Fix the failing CI checks', action: 'checks' });
      next.push({ text: 'Read the change', action: 'files' });
      next.push(
        p.canMerge
          ? { text: p.ci === 'passing' ? 'Approve and merge it here' : 'Approve and merge it here once CI passes', action: 'approve' }
          : { text: p.mergeBlocked ? `Approve and merge it on GitHub (${p.mergeBlocked.replace(/\.$/, '')})` : 'Approve and merge it on GitHub', action: 'github' },
      );
      return {
        tone: 'needs',
        title: 'Waiting for you',
        lead: `The gate rated it ${tier} risk, so it will not merge until a person reviews and approves it.`,
        why,
        whyTitle: 'Why it waits for you',
        checks: [review, ci],
        next,
      };
    }
    case 'blocked':
      return {
        tone: 'stuck',
        title: 'Blocked by CI',
        lead: 'CI is failing, so the gate holds this pull request until it passes.',
        why: why.filter((w) => w !== 'CI is failing'),
        whyTitle: 'Why',
        checks: [ci],
        next: [{ text: 'Fix the failing CI checks', action: 'checks' }, { text: 'The gate checks it again when CI turns green' }],
      };
    case 'pending':
      return { tone: 'working', title: 'Waiting for CI', lead: 'The gate decides once CI finishes.', why: [], whyTitle: 'Why', checks: [ci], next: [{ text: 'Nothing to do yet' }] };
    case 'would_auto_merge':
      return { tone: 'working', title: 'Merging on its own', lead: `${tier.charAt(0).toUpperCase() + tier.slice(1)} risk with green CI: the factory merges it without a person.`, why, whyTitle: 'Why', checks: [ci], next: [{ text: 'Nothing to do' }] };
    case 'not_ready':
      return { tone: 'idle', title: 'Not ready yet', lead: 'The gate waits until it is ready for review.', why, whyTitle: 'Why', checks: [], next: [{ text: 'Mark it ready for review on GitHub', action: 'github' }] };
    default:
      return { tone: 'idle', title: 'Checked', lead: '', why, whyTitle: 'Why', checks: [ci], next: [] };
  }
}
