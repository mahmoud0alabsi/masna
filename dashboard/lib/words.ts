// Shared wording, kept the same as the old server-rendered pages (src/revert/render.ts, src/dashboard.ts).

import type { MergeWatch, Signal } from '@api/types.ts';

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
