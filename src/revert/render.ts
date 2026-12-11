// How a post-merge watch reads on the dashboard and in `factory reverts`.

import { esc, when } from '../dashboard.ts';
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

const safeUrl = (u: string | null): string | null => (u && /^https?:\/\//i.test(u) ? u : null);

function sentence(w: MergeWatch): string {
  const check = w.check ? `<code>${esc(w.check)}</code>` : 'a required check';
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

/** The "After the merge" block on a PR page; empty when the merge is not watched. */
export function watchSection(w: MergeWatch | null, repo: string): string {
  if (!w) return '';
  const run = safeUrl(w.runUrl);
  const links = [
    w.revertPr ? `<a href="https://github.com/${esc(repo)}/pull/${w.revertPr}">Revert #${w.revertPr}</a>` : '',
    run ? `<a href="${esc(run)}">Failing run</a>` : '',
  ].filter(Boolean);
  const bad = ['revert_open', 'reverted', 'reported', 'rerun_requested'].includes(w.status);
  return `<section aria-labelledby="after-h"><h2 id="after-h">After the merge</h2>
    <p${bad ? ' class="bad"' : ''}>${sentence(w)}</p>
    ${w.reason ? `<p class="dim">${esc(w.reason)}</p>` : ''}
    ${links.length ? `<p>${links.join(' · ')}</p>` : ''}
    <p class="dim">Status: ${esc(WORDS[w.status])}, updated ${when(w.updatedAt)}.</p></section>`;
}

const BROKE: WatchStatus[] = ['rerun_requested', 'reverting', 'revert_open', 'reverted', 'reported', 'unconfirmed'];

/** "Recent reverts" on a project page: merges that broke (or may have broken) the default branch. */
export function recentRevertsSection(watches: MergeWatch[], project: string): string {
  const rows = watches.filter((w) => BROKE.includes(w.status));
  if (!rows.length) return '';
  return `<section aria-labelledby="rev-h"><h2 id="rev-h">Recent reverts</h2>
    <p class="dim">Merges after which a required check failed on the default branch.</p>
    <table class="hist"><thead><tr><th scope="col">Pull request</th><th scope="col">Check</th><th scope="col">Updated</th></tr></thead><tbody>${rows
      .map(
        // The status sits under the title: the history table hides its third column on phones.
        (w) => `<tr><td><a href="/projects/${esc(project)}/prs/${w.pr}"><span class="num">#${w.pr}</span> ${esc(w.title)}</a><br><span class="dim">${esc(WORDS[w.status])}${w.revertPr ? ` (revert #${w.revertPr})` : ''}</span></td><td>${w.check ? `<code>${esc(w.check)}</code>` : ''}</td><td class="dim">${when(w.updatedAt)}</td></tr>`,
      )
      .join('')}</tbody></table></section>`;
}

/** Plain text for `factory reverts`. */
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
