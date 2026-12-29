import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PrDetail } from '@api/types.ts';
import { gateChain } from '../lib/gateChain.ts';

type D = PrDetail['history'][number];
function detail(d: Partial<D>, over: Partial<PrDetail> = {}): PrDetail {
  const dec = {
    id: 1, project: 'w', prNumber: 11, headSha: 'f99fe76b', baseSha: 'a', policyHash: 'p', policySource: 'repo', mode: 'advisory',
    deterministicTier: 'low', llmTier: null, finalTier: 'low', verdict: 'would_auto_merge', reasons: [], tripwires: [], llm: null,
    createdAt: '2026-12-13T00:00:00Z', title: 't', url: '', author: 'me', ...d,
  } as D;
  return { project: 'w', repo: 'o/w', history: [dec], reasons: [], taskId: null, taskNum: null, files: [{ path: '.masna/policy.yml', status: 'modified', additions: 1, deletions: 1 }], outcome: null, report: null, inFlight: false, watch: null, ci: null, ciLive: false, ciUnlisted: false, mergeBlocked: null, approvedBy: null, failing: null, refused: null, mergesAlone: true, branch: { name: 'feature', fromFork: false, projectDeletes: false, choice: null, willDelete: false, result: null, canChange: true, locked: false }, ...over };
}

describe('gateChain', () => {
  it('a tripwire: changed files, the tripwire that fired, the AI skipped, the verdict waiting for you', () => {
    const c = gateChain(detail({ tripwires: ['review-controls:.masna/policy.yml'], deterministicTier: 'high', finalTier: 'high', verdict: 'needs_human' }, { reasons: [{ id: 'review-controls', detail: '.masna/policy.yml' }] }));
    assert.deepEqual(c.map((s) => s.kind), ['changed', 'rules', 'ai', 'verdict']);
    assert.deepEqual([c[0].title, c[0].sub], ['1 file, +1 −1', '.masna/policy.yml']);
    assert.deepEqual([c[1].label, c[1].title, c[1].sub, c[1].tone], ['Tripwire', 'Changes review or CI settings', '.masna/policy.yml', 'stuck']);
    assert.deepEqual([c[2].title, c[2].tone], ['Skipped', 'off']);
    assert.deepEqual([c[3].title, c[3].sub, c[3].tone], ['Needs you', 'high risk', 'needs']);
    assert.deepEqual(c.map((s) => Boolean(s.decided)), [false, true, false, false]);
  });
  it('no tripwire: the rules give the starting risk, the AI result shows, low risk merges', () => {
    const c = gateChain(detail({ llm: { tier: 'low', summary: 'docs only', concerns: [] } as unknown as D['llm'], llmTier: 'low' }, { reasons: [{ id: 'start', detail: 'docs' }] }));
    assert.deepEqual([c[1].label, c[1].title, c[1].sub], ['Rules', 'Low risk', 'rule “docs”']);
    assert.deepEqual([c[2].title, c[2].sub, c[2].tone], ['Low risk', 'docs only', 'plain']);
    assert.deepEqual([c[3].title, c[3].tone], ['Would auto-merge', 'done']);
  });
  it('many files name the count and the first path', () => {
    const files = [1, 2, 3].map((i) => ({ path: `src/f${i}.ts`, status: 'modified', additions: 10, deletions: 2 }));
    const c = gateChain(detail({}, { files }));
    assert.deepEqual([c[0].title, c[0].sub], ['3 files, +30 −6', 'src/f1.ts and 2 more']);
  });
});
