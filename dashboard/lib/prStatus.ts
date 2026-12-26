// Where a pull request stands, in words a person can act on: a one-sentence summary, each reason
// with where it came from, what has to be true before it merges, and which files set it off.
// Pure, so each case is unit-tested; the PR page only draws it.

import type { CiState, FailingCheck, PrDetail, ReasonItem } from '@api/types.ts';
import { reasonText } from './reasons.ts';

export type StatusTone = 'needs' | 'stuck' | 'done' | 'working' | 'idle';
export type CheckMark = 'ok' | 'bad' | 'wait' | 'none';
export type CheckAction = 'files' | 'checks';
export interface Check {
  label: string;
  mark: CheckMark;
  text: string;
  /** A line of evidence under the text, such as the error CI printed. */
  detail?: string;
  action?: CheckAction;
  /** A direct link for the action, such as the failing job. */
  href?: string;
}

export interface PrStatus {
  tone: StatusTone;
  title: string;
  lead: string;
  /** What has to be true before it can merge (open PRs only). */
  checks: Check[];
  /** How many checks are not met yet. */
  left: number;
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
  files: { path: string }[];
  /** Why CI is failing, when GitHub let us read it. */
  failing?: FailingCheck[] | null;
  /** The person can approve and merge right here in the dashboard. */
  approveHere?: boolean;
  /** GitHub refused to merge the current head. */
  refused?: { message: string; retrying: boolean } | null;
  /** False when the policy would let it merge on its own but a person has to approve. */
  mergesAlone?: boolean;
}

/** What the rules here read, from a PR as the API gives it. */
export function prInput(data: PrDetail, approveHere: boolean): PrStatusInput {
  const d = data.history[0];
  return {
    verdict: d.verdict,
    tier: d.finalTier,
    ruleTier: d.deterministicTier,
    tripwires: d.tripwires,
    reasons: data.reasons,
    state: data.outcome?.state ?? null,
    ci: data.ci,
    approvedBy: data.approvedBy,
    files: data.files,
    failing: data.failing,
    refused: data.refused,
    mergesAlone: data.mergesAlone,
    approveHere,
  };
}

/** Whether an open PR is waiting for a person, whatever the policy would have allowed. */
export const needsPerson = (p: { verdict: string; mergesAlone?: boolean }) => p.verdict === 'needs_human' || (p.verdict === 'would_auto_merge' && p.mergesAlone === false);

/** A short name for a person: a GitHub noreply address gives the login, any other email its name part. */
export const shortName = (by: string) => by.replace(/^\d+\+/, '').replace(/@.*$/, '');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Lower-case the first letter mid-sentence, unless it starts an acronym like PIN. */
const low = (s: string) => (/^[A-Z][A-Z]/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

function ciCheck(ci: CiState, failing?: FailingCheck[] | null): Check {
  if (ci === 'passing') return { label: 'CI', mark: 'ok', text: 'Passing', action: 'checks' };
  if (ci === 'failing') {
    const f = failing?.[0];
    if (!f) return { label: 'CI', mark: 'bad', text: 'Failing: fix it before this can merge', action: 'checks' };
    const more = failing!.length > 1 ? ` (and ${failing!.length - 1} more)` : '';
    return { label: 'CI', mark: 'bad', text: `${f.step ? `“${f.step.replace(/^Run /, '')}” in ${f.name}` : f.name} failed${more}`, detail: f.error, action: 'checks', href: f.url };
  }
  if (ci === 'running') return { label: 'CI', mark: 'wait', text: 'Still running', action: 'checks' };
  return { label: 'CI', mark: 'none', text: 'No checks reported yet' };
}

const done = (checks: Check[]) => checks.filter((c) => c.mark !== 'ok').length;

export function prStatus(p: PrStatusInput): PrStatus {
  const state = p.state ?? 'open';
  if (state === 'merged') {
    return {
      tone: 'done',
      title: 'Merged',
      lead: p.approvedBy ? `Merged after ${shortName(p.approvedBy)} approved it.` : p.verdict === 'would_auto_merge' ? 'Merged on its own: low risk with green CI.' : 'Merged.',
      checks: [],
      left: 0,
    };
  }
  if (state === 'closed') return { tone: 'idle', title: 'Closed without merging', lead: 'Nothing more happens to this pull request.', checks: [], left: 0 };

  const ci = ciCheck(p.ci, p.failing);
  if (p.refused) {
    const why = `GitHub refused the merge: ${p.refused.message.replace(/\.?$/, '.')}`;
    const approved = p.approvedBy ? 'Approved, ' : '';
    const title = p.refused.retrying ? `${approved}retrying` : `${approved}not merged`;
    return {
      tone: p.refused.retrying ? 'working' : 'stuck',
      title: cap(title),
      lead: p.refused.retrying ? `${why} Masna tries again shortly.` : `${why} Masna stopped retrying. Fix the cause, then press “Check again”.`,
      checks: [ci],
      left: 0,
    };
  }
  if (p.approvedBy) return { tone: 'working', title: 'Approved, merging', lead: `${shortName(p.approvedBy)} approved it here; Masna merges it once GitHub allows.`, checks: [ci], left: 0 };
  switch (needsPerson(p) ? 'needs_human' : p.verdict) {
    case 'needs_human': {
      const checks: Check[] = [
        { label: 'Gate decision', mark: 'ok', text: `${cap(p.tier)} risk: a person merges it${p.verdict === 'would_auto_merge' ? ' (automatic merging is not on for this PR)' : ''}` },
        ci,
        {
          label: 'Your approval',
          mark: 'wait',
          text: p.approveHere
            ? 'Read the change, then approve it here with the button below. No GitHub review needed, even on your own PRs.'
            : 'Read the change, then approve and merge it on GitHub.',
          action: 'files',
        },
      ];
      const left = done(checks);
      return { tone: 'needs', title: p.ci === 'failing' ? 'Not ready to merge' : 'Waiting for you', lead: `${left} of ${checks.length} left`, checks, left };
    }
    case 'blocked': {
      const checks: Check[] = [ci];
      return { tone: 'stuck', title: 'Blocked by CI', lead: 'The gate checks it again when CI turns green.', checks, left: done(checks) };
    }
    case 'pending':
      if (p.ci === 'passing' || p.ci === 'failing') return { tone: 'working', title: `CI ${p.ci === 'passing' ? 'passed' : 'failed'}, deciding`, lead: 'The gate is deciding now.', checks: [ci], left: done([ci]) };
      return { tone: 'working', title: 'Waiting for CI', lead: 'The gate decides once CI finishes.', checks: [ci], left: done([ci]) };
    case 'would_auto_merge':
      return { tone: 'working', title: 'Merging on its own', lead: `${cap(p.tier)} risk with green CI: no person needed.`, checks: [ci], left: done([ci]) };
    case 'not_ready':
      return { tone: 'idle', title: 'Not ready yet', lead: 'Mark it ready for review on GitHub and the gate checks it.', checks: [], left: 0 };
    default:
      return { tone: 'idle', title: 'Checked', lead: '', checks: [ci], left: done([ci]) };
  }
}

/** Where a reason came from. */
export type ReasonKind = 'tripwire' | 'rule' | 'policy' | 'size' | 'ai' | 'author' | 'ci' | 'state' | 'other';
export interface ReasonRow {
  kind: ReasonKind;
  text: string;
  /** A file or a rule the reason is about. */
  detail?: string;
}
export const REASON_SOURCE: Record<ReasonKind, string> = {
  tripwire: 'Tripwire',
  rule: 'Rule',
  policy: 'Policy',
  size: 'Size',
  ai: 'AI check',
  author: 'Author',
  ci: 'CI',
  state: 'Status',
  other: 'Gate',
};
const KIND: Record<string, ReasonKind> = {
  size: 'size',
  'policy-medium': 'policy',
  'policy-high': 'policy',
  'policy-human': 'policy',
  auto: 'policy',
  author: 'author',
  draft: 'state',
  closed: 'state',
  'ci-failing': 'ci',
  'ci-running': 'ci',
  'no-ci': 'ci',
  ai: 'ai',
  'ai-failed': 'ai',
  'ai-concern': 'ai',
  'no-files': 'other',
  truncated: 'other',
  raw: 'other',
};

/** The reasons, most specific first, each with where it came from. */
export function reasonRows(p: Pick<PrStatusInput, 'reasons' | 'tripwires' | 'ruleTier'>): ReasonRow[] {
  const trip = new Set(p.tripwires.map((t) => t.split(':')[0]));
  const rows: ReasonRow[] = p.reasons.map((r) => {
    if (r.id === 'start') {
      const rule = r.detail && r.detail !== 'default' ? r.detail : null;
      return rule ? { kind: 'rule', text: `The rule “${rule}” covers these files and rates them ${p.ruleTier} risk` } : { kind: 'rule', text: reasonText(r) };
    }
    const kind: ReasonKind = trip.has(r.id) || !(r.id in KIND) ? 'tripwire' : KIND[r.id];
    const detail = kind === 'tripwire' && r.detail ? r.detail : undefined;
    return { kind, text: reasonText(r), detail };
  });
  const ORDER: ReasonKind[] = ['tripwire', 'size', 'author', 'ai', 'ci', 'state', 'other', 'rule', 'policy'];
  return rows.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

/** Files a tripwire fired on, with the tripwire's words. */
export function flaggedFiles(p: Pick<PrStatusInput, 'reasons' | 'tripwires'>): Map<string, string> {
  const out = new Map<string, string>();
  for (const t of p.tripwires) {
    const i = t.indexOf(':');
    if (i < 0) continue;
    const name = t.slice(0, i);
    const r = p.reasons.find((x) => x.id === name);
    out.set(t.slice(i + 1), r ? reasonText(r) : name);
  }
  return out;
}

export type Seg = { text: string; tone?: 'file' | 'risk' | 'bad' | 'ok' };

/** "This PR changes 25 files" and what set its risk, without a full stop; `past` says it of a pull request that is over. */
export function whatAndWhy(p: PrStatusInput, past = false): { what: Seg[]; because: Seg[] } {
  const n = p.files.length;
  const what: Seg[] = n === 0 ? [{ text: 'This PR' }] : [{ text: 'This PR changes ' }, n === 1 ? { text: p.files[0].path, tone: 'file' } : { text: `${n} files` }];
  const trip = flaggedFiles(p);
  const size = p.reasons.find((r) => r.id === 'size');
  const ai = p.reasons.find((r) => r.id === 'ai' || r.id === 'ai-failed');
  const start = p.reasons.find((r) => r.id === 'start');
  const rule = start?.detail && start.detail !== 'default' ? start.detail : null;
  const risk: Seg = { text: `${p.tier} risk`, tone: 'risk' };
  const because: Seg[] = trip.size
    ? [{ text: `. It touches ${[...new Set(trip.values())].map(low).join(' and ')} (a tripwire), which makes it ` }, risk]
    : size
      ? [{ text: `. At ${size.detail ?? 'many'} lines it is over the small-change limit, so it is ` }, risk]
      : ai
        ? [{ text: '. The AI check rated it ' }, risk]
        : rule
          ? [{ text: `. The rule “${rule}” rates ${n === 1 ? 'that file' : 'these files'} ` }, risk]
          : start
            ? [{ text: '. No rule covers these files, which makes it ' }, risk]
            : [{ text: '. It is ' }, risk];
  if (!past) return { what, because };
  const said = (segs: Seg[]) =>
    segs.map((x) => ({ ...x, text: x.text.replace(/^This PR changes /, 'This PR changed ').replace(/\bIt touches\b/, 'It touched').replace(/\bmakes it\b/, 'made it').replace(/\brates\b/, 'rated').replace(/\bit is\b/g, 'it was').replace(/^\. It is /, '. It was ') }));
  return { what: said(what), because: said(because) };
}

/** The PR in one sentence: what it changes, why it waits or what happened, and CI. */
export function summary(p: PrStatusInput): Seg[] {
  const state = p.state ?? 'open';
  const { what, because } = whatAndWhy(p);
  if (state === 'merged') {
    const past = whatAndWhy(p, true);
    const by = p.approvedBy ? ` after ${shortName(p.approvedBy)} approved it` : '';
    return p.verdict === 'needs_human'
      ? [...past.what, ...past.because, { text: `, so it needed a person. It was merged${by}.` }]
      : [...past.what, { text: `. It was merged${by || ' on its own'}.` }];
  }
  if (state === 'closed') return [...what, { text: '. It was closed without merging.' }];
  const ci: Seg[] =
    p.ci === 'failing'
      ? [{ text: ', and right now ' }, { text: 'CI is failing', tone: 'bad' }, { text: '.' }]
      : p.ci === 'running'
        ? [{ text: ', and CI is still running.' }]
        : p.ci === 'passing'
          ? [{ text: '. ' }, { text: 'CI is passing', tone: 'ok' }, { text: '.' }]
          : [{ text: '.' }];
  switch (p.verdict) {
    case 'needs_human':
      return [...what, ...because, { text: p.approvedBy ? '; it is approved and merging' : ', so Masna won’t merge it without you' }, ...ci];
    case 'would_auto_merge':
      if (needsPerson(p)) return [...what, ...because, { text: p.approvedBy ? '; it is approved and merging' : '. Automatic merging is not on for this PR, so it waits for you' }, ...(p.ci === 'passing' ? [{ text: '. ' }, { text: 'CI is passing', tone: 'ok' as const }, { text: '.' }] : ci)];
      return [...what, ...because, { text: ', so Masna merges it on its own once CI is green' }, ...ci];
    case 'blocked':
      return [...what, { text: '. The gate holds it because ' }, { text: 'CI is failing', tone: 'bad' }, { text: '.' }];
    case 'pending':
      return [...what, { text: p.ci === 'passing' || p.ci === 'failing' ? '. CI has finished; the gate is deciding.' : '. The gate decides once CI finishes.' }];
    case 'not_ready':
      return [...what, { text: '. It is still a draft, so the gate waits.' }];
    default:
      return [...what, { text: '.' }];
  }
}
