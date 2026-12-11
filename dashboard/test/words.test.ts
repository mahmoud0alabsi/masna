import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { MergeWatch } from '@api/types.ts';
import { prUrl, VERDICT_LABELS, verdictSignal, watchSentence, WATCH_WORDS } from '../lib/words.ts';

const w = (p: Partial<MergeWatch>): MergeWatch =>
  ({ project: 'web', pr: 39, title: 't', mergeSha: 'm', beforeSha: 'b', mergedAt: '', auto: true, status: 'watching', check: null, runUrl: null, revertPr: null, revertSha: null, autoMerge: false, ...p }) as MergeWatch;

describe('words', () => {
  it('say what happened after a merge, in the old dashboard wording', () => {
    assert.equal(WATCH_WORDS.revert_open, 'revert open');
    assert.equal(watchSentence(w({ status: 'watching' })), 'The factory is watching CI on the merge commit.');
    assert.equal(
      watchSentence(w({ status: 'revert_open', check: 'test', autoMerge: false })),
      'test failed on the default branch after this merge, so a revert is open. A person needs to merge it.',
    );
    assert.equal(watchSentence(w({ status: 'clean' })), 'CI passed on the merge commit.');
  });
  it('label verdicts and colour them by who must act', () => {
    assert.equal(VERDICT_LABELS.needs_human, 'Needs a person');
    assert.equal(verdictSignal('needs_human'), 'needs_person');
    assert.equal(verdictSignal('blocked'), 'broke_main');
    assert.equal(verdictSignal('would_auto_merge'), 'idle');
  });
  it('link PRs on GitHub only for a plain owner/name repo', () => {
    assert.equal(prUrl('acme/web', 41), 'https://github.com/acme/web/pull/41');
    assert.equal(prUrl('acme/web"><x', 41), null);
  });
});
