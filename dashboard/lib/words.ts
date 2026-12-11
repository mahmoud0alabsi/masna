// Shared wording, kept the same as the old server-rendered pages (src/revert/render.ts, src/dashboard.ts).

import type { MergeWatch, PrDetail, Signal } from '@api/types.ts';

type WatchStatus = MergeWatch['status'];
type Verdict = 'would_auto_merge' | 'needs_human' | 'blocked' | 'pending' | 'not_ready';

export const WATCH_WORDS: Record<WatchStatus, string> = {
  watching: 'watching',
  rerun_requested: 're-running CI',
  reverting: 'opening a revert',
  revert_open: 'revert open',
  reverted: 'reverted',
  reported: 'reported',
  skipped: 'skipped',
  unconfirmed: 'unconfirmed',
  clean: 'clean',
};

export function watchSentence(w: MergeWatch): string {
  const check = w.check ?? 'a required check';
  switch (w.status) {
    case 'watching':
      return 'The factory is watching CI on the merge commit.';
    case 'rerun_requested':
      return `${check} failed on the merge commit. The factory re-ran it to rule out a flaky test.`;
    case 'reverting':
      return `${check} failed on the default branch after this merge. The factory is opening a revert.`;
    case 'revert_open':
      return `${check} failed on the default branch after this merge, so a revert is open.${w.autoMerge ? ' The factory will merge it on its own once its CI passes.' : ' A person needs to merge it.'}`;
    case 'reverted':
      return `${check} failed on the default branch after this merge. The revert was merged.`;
    case 'reported':
      return `${check} failed on the default branch after this merge. The factory reported it and did not revert on its own.`;
    case 'unconfirmed':
      return `${check} failed once on the merge commit, but the failure was never confirmed.`;
    case 'skipped':
      return 'The factory stopped watching without acting.';
    case 'clean':
      return 'CI passed on the merge commit.';
  }
}

export const VERDICT_LABELS: Record<Verdict, string> = {
  would_auto_merge: 'Would auto-merge',
  needs_human: 'Needs a person',
  blocked: 'Blocked',
  pending: 'Waiting on CI',
  not_ready: 'Not ready',
};

export function verdictSignal(v: string): Signal {
  if (v === 'needs_human') return 'needs_person';
  if (v === 'blocked') return 'broke_main';
  if (v === 'pending') return 'running';
  return 'idle';
}

/** GitHub is the only git host; anything that is not a plain owner/name gets no link. */
export function prUrl(repo: string, n: number): string | null {
  return /^[\w.-]+\/[\w.-]+$/.test(repo) ? `https://github.com/${repo}/pull/${n}` : null;
}

export const safeHttp = (u: string | null | undefined): string | null => (u && /^https?:\/\//i.test(u) ? u : null);

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

type OutcomeLike = NonNullable<PrDetail['outcome']>;

export function outcomeText(o: OutcomeLike | null | undefined, long = false): string {
  const bits: string[] = [];
  if (o?.approvals) bits.push(plural(o.approvals, 'approval'));
  if (o?.changesRequested) bits.push(plural(o.changesRequested, 'change request'));
  if (!o || o.state === 'open') return bits.length ? `Open: ${bits.join(', ')}` : long ? 'Still open, with no reviews yet.' : 'Open';
  if (o.reverted) bits.push(`reverted in #${o.revertPr ?? '?'}`);
  return [o.state === 'merged' ? 'Merged' : 'Closed', ...bits].join(', ');
}

/** The one reason a row shows: the one that set the final tier. */
export function headline(d: { tripwires: string[]; reasons: string[] }): string {
  if (d.tripwires.length) return `Tripwire: ${d.tripwires.map((t) => t.split(':')[0]).join(', ')}`;
  const pick = (re: RegExp) => d.reasons.find((x) => re.test(x));
  const r = pick(/^content tripwire/i) ?? pick(/^size escalation/i) ?? pick(/^llm|AI classifier/i) ?? pick(/^tier \w+ from/i) ?? d.reasons[0] ?? '';
  return r.replace(/^tier (\w+) from /, '').replace(/\(rule ([^)]+)\)/, '— rule “$1”');
}

export type ReasonLine = { kind: 'tripwire'; label: string; text: string } | { kind: 'plain'; text: string } | { kind: 'start'; text: string };

/** Tripwires first, then escalations, then the rest, then the starting tier. */
export function orderedReasons(d: { reasons: string[] }): ReasonLine[] {
  const rank = (r: string) => (/tripwire/i.test(r) ? 0 : /^size escalation|classifier|^llm/i.test(r) ? 1 : /^tier \w+ from/i.test(r) ? 3 : 2);
  return [...d.reasons]
    .sort((a, b) => rank(a) - rank(b))
    .map((r): ReasonLine => {
      if (/tripwire/i.test(r)) {
        const m = /^(content tripwire|tripwire) ([\w-]+)(.*)$/i.exec(r);
        return { kind: 'tripwire', label: m ? `Tripwire: ${m[2]}` : 'Tripwire', text: m ? m[3] : ` ${r}` };
      }
      if (/^tier \w+ from/i.test(r)) return { kind: 'start', text: `Starting point: ${r.replace(/^tier (\w+) from /, '$1 risk from ')}` };
      return { kind: 'plain', text: r };
    });
}
