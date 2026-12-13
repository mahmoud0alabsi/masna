// How a post-merge watch reads in `factory reverts`.

import type { MergeWatch, WatchStatus } from './store.ts';

const WORDS: Record<WatchStatus, string> = {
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

/** One line per watch for `factory reverts`. */
export function formatReverts(watches: MergeWatch[]): string {
  if (!watches.length) return 'No merges watched yet.';
  return watches
    .map((w) => {
      const what = w.check ? `${w.check}${w.revertPr ? ` → #${w.revertPr}` : ''}` : '';
      const why = w.reason ? `(${w.reason})` : '';
      return `${`${w.project} #${w.pr}`.padEnd(12)} ${WORDS[w.status].padEnd(14)} ${[what, why].filter(Boolean).join(' ')}`.trimEnd();
    })
    .join('\n');
}
