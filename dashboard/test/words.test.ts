import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { MergeWatch } from '@api/types.ts';
import { BROKE_STATUSES, enforceEventText, headline, orderedReasons, outcomeText, plural, prUrl, VERDICT_LABELS, verdictSignal, watchSentence, WATCH_WORDS } from '../lib/words.ts';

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

  it('say what happened to a PR, like the old pages', () => {
    assert.equal(plural(1, 'approval'), '1 approval');
    assert.equal(plural(2, 'approval'), '2 approvals');
    assert.equal(outcomeText(null), 'Open');
    assert.equal(outcomeText(null, true), 'Still open, with no reviews yet.');
    assert.equal(outcomeText({ project: 'web', prNumber: 1, state: 'open', approvals: 1, changesRequested: 2, reverted: false }), 'Open: 1 approval, 2 change requests');
    assert.equal(outcomeText({ project: 'web', prNumber: 1, state: 'merged', approvals: 0, changesRequested: 0, reverted: true, revertPr: 9 }), 'Merged, reverted in #9');
  });
  it('pick the reason that set the tier, tripwires first', () => {
    const d = { tripwires: [] as string[], reasons: ['tier low from docs (rule docs-only)', 'size escalation: 900 lines'] };
    assert.equal(headline(d), 'size escalation: 900 lines');
    assert.equal(headline({ tripwires: ['secrets: .env'], reasons: [] }), 'Tripwire: secrets');
    assert.equal(headline({ tripwires: [], reasons: ['tier low from docs (rule docs-only)'] }), 'docs — rule “docs-only”');
    assert.deepEqual(orderedReasons({ reasons: ['ci green', 'tier low from docs', 'tripwire migrations touched'] }), [
      { kind: 'tripwire', label: 'Tripwire: migrations', text: ' touched' },
      { kind: 'plain', text: 'ci green' },
      { kind: 'start', text: 'Starting point: low risk from docs' },
    ]);
  });

  it('word enforcement events like the old panel', () => {
    assert.equal(enforceEventText('enforce.merged', { pr: 7, sha: 'abcdef123456', auto: true }), 'merged #7 at abcdef12 without a person');
    assert.equal(enforceEventText('enforce.tier_on', { by: 'ana', tier: 'low', forced: true }), 'ana switched the low tier on before it graduated');
    assert.equal(enforceEventText('enforce.group_checked', { prs: [1, 2], state: 'passed' }), 'merge group of #1, #2: passed');
    assert.equal(enforceEventText('enforce.something_new', {}), 'enforce.something_new');
    assert.ok(BROKE_STATUSES.includes('reverted') && !BROKE_STATUSES.includes('watching'));
  });
});
