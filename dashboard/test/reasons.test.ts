import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ReasonItem } from '@api/types.ts';
import { reasonText, whyItWaits } from '../lib/reasons.ts';

describe('PR reasons in plain words', () => {
  it('words built-in reasons plainly', () => {
    assert.equal(reasonText({ id: 'review-controls', detail: '.github/workflows/ci.yml' }), 'Changes review or CI settings');
    assert.equal(reasonText({ id: 'test-weakening' }), 'Weakens or removes tests');
    assert.equal(reasonText({ id: 'prompt-injection' }), 'Has text aimed at AI reviewers');
    assert.equal(reasonText({ id: 'agent-instructions' }), 'Changes instructions for agents');
    assert.equal(reasonText({ id: 'size', detail: '227' }), '227 lines, over the small-change limit');
    assert.equal(reasonText({ id: 'policy-medium' }), 'Medium risk always needs a person');
    assert.equal(reasonText({ id: 'ai', detail: 'high' }), 'The AI check rated it high risk');
    assert.equal(reasonText({ id: 'start', detail: 'docs' }), 'Starts at the risk of rule “docs”');
  });
  it('uses the project policy for its own tripwires, else the id', () => {
    assert.equal(reasonText({ id: 'database', text: 'schema changes need a person' }), 'Schema changes need a person');
    assert.equal(reasonText({ id: 'auth' }), 'auth');
    assert.equal(reasonText({ id: 'database' }), 'database');
    assert.equal(reasonText({ id: 'billing-x' }), 'billing-x');
    assert.equal(reasonText({ id: 'raw', text: 'something new' }), 'something new');
  });
  it('says why a PR waits from the first reason that set its tier', () => {
    const row = (verdict: string, reasons: ReasonItem[], state = 'open') => ({ decision: { verdict }, reasons, outcome: { state } });
    assert.equal(whyItWaits(row('needs_human', [{ id: 'size', detail: '227' }, { id: 'policy-medium' }])), '227 lines, over the small-change limit');
    assert.equal(whyItWaits(row('blocked', [])), 'CI is failing');
    assert.equal(whyItWaits(row('pending', [])), 'Waiting for CI');
    assert.equal(whyItWaits(row('would_auto_merge', [])), 'Not waiting: low risk');
    assert.equal(whyItWaits(row('needs_human', [], 'merged')), '—');
    assert.equal(whyItWaits(row('needs_human', [{ id: 'start', detail: 'default' }])), 'No rule covers these files, so it starts as high risk');
    assert.equal(whyItWaits(row('needs_human', [{ id: 'policy-medium' }, { id: 'start', detail: 'money' }])), 'Medium risk always needs a person');
    assert.equal(whyItWaits({ decision: { verdict: 'needs_human' }, reasons: [], outcome: null }), 'Needs a person');
  });
  it('words every reason the gate writes', () => {
    assert.equal(reasonText({ id: 'policy-high' }), 'High risk always needs a person');
    assert.equal(reasonText({ id: 'policy-human', detail: 'low' }), 'The policy sends low risk to a person');
    assert.equal(reasonText({ id: 'auto', detail: 'low' }), 'Low risk with green CI merges on its own');
    assert.equal(reasonText({ id: 'draft' }), 'Still a draft');
    assert.equal(reasonText({ id: 'closed' }), 'Closed without merging');
    assert.equal(reasonText({ id: 'author', detail: 'dependabot[bot]' }), 'dependabot[bot] always needs a person');
    assert.equal(reasonText({ id: 'ci-failing' }), 'CI is failing');
    assert.equal(reasonText({ id: 'ci-running' }), 'Waiting for CI');
    assert.equal(reasonText({ id: 'no-ci' }), 'No CI checks reported, and the policy requires them');
    assert.equal(reasonText({ id: 'ai-failed' }), 'The AI check failed, so it counts as high risk');
    assert.equal(reasonText({ id: 'ai-concern', detail: 'touches money' }), 'AI concern: touches money');
    assert.equal(reasonText({ id: 'no-files' }), 'No changed files, so it uses the default risk');
    assert.equal(reasonText({ id: 'truncated' }), 'Diff too large to check in full');
  });
  it('picks the tier-setting reason over the policy rule for why it waits', () => {
    const row = { decision: { verdict: 'needs_human' }, reasons: [{ id: 'policy-high' }, { id: 'start', detail: 'dependencies-and-build' }], outcome: null };
    assert.equal(whyItWaits(row), 'Starts at the risk of rule “dependencies-and-build”');
    assert.equal(whyItWaits({ ...row, decision: { verdict: 'not_ready' }, reasons: [{ id: 'draft' }] }), 'Still a draft');
  });
  it('does not repeat a stale CI verdict when live CI now passes', () => {
    const row = (verdict: string) => ({ decision: { verdict }, reasons: [], outcome: null, ci: 'passing' as const, ciLive: true });
    assert.equal(whyItWaits(row('blocked')), 'CI passes now; waiting for the gate to check again');
    assert.equal(whyItWaits(row('pending')), 'CI passes now; waiting for the gate to check again');
    assert.equal(whyItWaits({ ...row('blocked'), ciLive: false }), 'CI is failing');
  });
});
