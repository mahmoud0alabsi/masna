import type { MergeWatch } from '@api/types.ts';
import { prUrl, safeHttp, watchSentence, WATCH_WORDS } from '../lib/words';

/** "After the merge": what CI said on the merge commit and what the factory did about it. */
export function WatchBlock({ watch, repo }: { watch: MergeWatch; repo: string }) {
  const bad = ['reverting', 'revert_open', 'reverted', 'reported'].includes(watch.status);
  const revert = watch.revertPr ? prUrl(repo, watch.revertPr) : null;
  const run = safeHttp(watch.runUrl);
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <span className={`text-xs font-medium ${bad ? 'text-st-stuck' : watch.status === 'clean' ? 'text-st-done' : 'text-st-working'}`}>{WATCH_WORDS[watch.status]}</span>
      <p className="text-ink">{watchSentence(watch)}</p>
      <div className="flex flex-wrap gap-3 text-xs">
        {revert && (
          <a href={revert} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-ink">
            Revert #{watch.revertPr}
          </a>
        )}
        {run && (
          <a href={run} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-ink">
            Failing run
          </a>
        )}
      </div>
    </div>
  );
}
