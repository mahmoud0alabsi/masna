import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseChallenge, parseFinalCall } from '../src/agents/prompts.ts';
import { agentFor } from '../src/config.ts';
import { debateSummary, mergeDebate } from '../src/tasks/debate.ts';
import type { Finding } from '../src/tasks/types.ts';

const fence = (o: unknown) => '```json\n' + JSON.stringify(o) + '\n```';
const F = (priority: 1 | 2 | 3 | 4 | 5, message: string): Finding => ({ severity: priority >= 4 ? 'blocking' : 'minor', priority, message });

describe('challenger review', () => {
  it('reads verdicts, and a refutation must quote the code', () => {
    const r = parseChallenge(fence({
      verdicts: [
        { finding: 1, verdict: 'confirm', reason: 'yes' },
        { finding: 2, verdict: 'refute', reason: 'handled', evidence: 'if (!x) return' },
        { finding: 3, verdict: 'refute', reason: 'trust me' },
        { finding: 4, verdict: 'downgrade', severity: 'P2', reason: 'cosmetic' },
        { finding: 9, verdict: 'confirm', reason: 'no such finding' },
        { finding: 1, verdict: 'refute', reason: 'duplicate', evidence: 'x' },
      ],
      added: [
        { severity: 'P5', file: 'a.ts', evidence: 'eval(input)', message: 'code injection' },
        { severity: 'P3', evidence: 'x', message: 'too small to add' },
        { severity: 'P4', message: 'no evidence' },
      ],
    }), 4);
    assert.deepEqual(r.verdicts.map((v) => [v.finding, v.verdict]), [[1, 'confirm'], [2, 'refute'], [4, 'downgrade']]);
    assert.equal(r.verdicts[2].severity, 2);
    assert.deepEqual(r.added.map((f) => f.message), ['code injection']);
    assert.throws(() => parseChallenge('no json', 1), /no challenge JSON/);
  });

  it('merges: agreed, downgraded, contested when kept, withdrawn when not, and added', () => {
    const findings = [F(4, 'a'), F(4, 'b'), F(5, 'c'), F(4, 'd'), F(3, 'e')];
    const verdicts = [
      { finding: 1, verdict: 'confirm' as const, reason: '' },
      { finding: 2, verdict: 'downgrade' as const, severity: 2 as const, reason: 'cosmetic' },
      { finding: 3, verdict: 'refute' as const, reason: 'handled', evidence: 'x' },
      { finding: 4, verdict: 'refute' as const, reason: 'wrong file', evidence: 'y' },
    ];
    const final = new Map([[3, { keep: true, reason: 'still broken' }], [4, { keep: false, reason: 'right' }]]);
    const r = mergeDebate(findings, verdicts, [F(5, 'new')], final);
    assert.deepEqual(r.findings.map((f) => [f.message, f.priority, f.debate]), [['a', 4, 'agreed'], ['b', 2, 'downgraded'], ['c', 5, 'contested'], ['e', 3, 'agreed'], ['new', 5, 'added']]);
    assert.deepEqual(r.withdrawn.map((f) => f.message), ['d']);
    assert.deepEqual(r.counts, { agreed: 2, downgraded: 1, contested: 1, withdrawn: 1, added: 1 });
    assert.equal(debateSummary('Codex', r.counts), 'Challenged by Codex: 2 agreed, 1 downgraded, 1 contested, 1 withdrawn, 1 added.');
  });

  it('a downgrade never raises a finding, and a refutation with no final call stays as contested', () => {
    const r = mergeDebate([F(2, 'x'), F(4, 'y')], [{ finding: 1, verdict: 'downgrade', severity: 4, reason: '' }, { finding: 2, verdict: 'refute', reason: 'no', evidence: 'z' }], [], new Map());
    assert.deepEqual(r.findings.map((f) => [f.priority, f.debate]), [[2, 'downgraded'], [4, 'contested']]);
  });

  it('reads the final call', () => {
    const m = parseFinalCall(fence({ decisions: [{ finding: 1, decision: 'withdraw', reason: 'ok' }, { finding: 2, decision: 'maybe' }] }), 2);
    assert.deepEqual([...m], [[1, { keep: false, reason: 'ok' }]]);
  });

  it('the challenger is the other vendor by default, with its own credential', () => {
    assert.deepEqual(agentFor({}, 'challenge'), { kind: 'codex', credentialEnv: 'OPENAI_API_KEY' });
    assert.deepEqual(agentFor({ agent: { reviewer: 'codex', reviewerCredentialEnv: 'MY_OPENAI' } }, 'challenge'), { kind: 'claude-code', credentialEnv: 'CLAUDE_CODE_OAUTH_TOKEN' });
    assert.deepEqual(agentFor({ agent: { reviewer: 'codex', reviewerCredentialEnv: 'MY_OPENAI' } }, 'challenge', 'codex'), { kind: 'codex', credentialEnv: 'MY_OPENAI' });
  });
});
