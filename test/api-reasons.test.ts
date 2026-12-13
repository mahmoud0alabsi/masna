import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseReasons } from '../src/api/reasons.ts';

const POLICY = { database: 'schema changes need a person' };

describe('parseReasons', () => {
  it('reads tripwires with the policy reason, and built-ins by id', () => {
    assert.deepEqual(
      parseReasons({ reasons: ['tier high from db/m.sql (no rule matched → default)', 'tripwire: database'], tripwires: ['database:db/m.sql'] }, POLICY)[0],
      { id: 'database', detail: 'db/m.sql', text: 'schema changes need a person' },
    );
    assert.deepEqual(parseReasons({ reasons: ['tripwire: review-controls'], tripwires: ['review-controls:.github/workflows/ci.yml'] }, { 'review-controls': 'x' })[0], {
      id: 'review-controls',
      detail: '.github/workflows/ci.yml',
    });
  });
  it('reads content tripwires once, with the file', () => {
    const r = parseReasons({ reasons: ['content tripwire test-weakening in src/a.test.ts: disables …: "it.skip("'], tripwires: ['test-weakening:src/a.test.ts'] }, {});
    assert.deepEqual(r.filter((x) => x.id === 'test-weakening'), [{ id: 'test-weakening', detail: 'src/a.test.ts' }]);
    assert.equal(r.length, 1);
  });
  it('reads size escalation as lines over the limit', () => {
    const r = parseReasons({ reasons: ['tier low from docs/faq.md (rule docs)', 'size escalation low→medium: 227 lines / 1 files exceeds low limit', 'policy: medium tier → human'], tripwires: [] }, {});
    assert.deepEqual(r.map((x) => x.id), ['size', 'policy-medium', 'start']);
    assert.equal(r[0].detail, '227');
    assert.equal(r[2].detail, 'docs');
  });
  it('reads a default starting tier', () => {
    assert.deepEqual(parseReasons({ reasons: ['tier high from db/m.sql (no rule matched → default)'], tripwires: [] }, {}), [{ id: 'start', detail: 'default' }]);
  });
  it('keeps anything it cannot read as raw text', () => {
    assert.deepEqual(parseReasons({ reasons: ['something new'], tripwires: [] }, {}), [{ id: 'raw', text: 'something new' }]);
    assert.deepEqual(parseReasons({ reasons: [], tripwires: [] }, {}), []);
  });
  it('reads every reason the gate writes', () => {
    const ids = (r: string) => parseReasons({ reasons: [r], tripwires: [] }, {}).map((x) => [x.id, x.detail ?? '']);
    assert.deepEqual(ids('high tier always needs a human'), [['policy-high', '']]);
    assert.deepEqual(ids('policy: low tier → human'), [['policy-human', 'low']]);
    assert.deepEqual(ids('policy: low tier → auto, CI green'), [['auto', 'low']]);
    assert.deepEqual(ids('PR is a draft'), [['draft', '']]);
    assert.deepEqual(ids('PR closed without merge'), [['closed', '']]);
    assert.deepEqual(ids('author dependabot[bot] is in always_human_authors'), [['author', 'dependabot[bot]']]);
    assert.deepEqual(ids('CI checks failing'), [['ci-failing', '']]);
    assert.deepEqual(ids('CI checks still running'), [['ci-running', '']]);
    assert.deepEqual(ids('no CI checks reported and require_checks is on'), [['no-ci', '']]);
    assert.deepEqual(ids('LLM raised tier low→medium'), [['ai', 'medium']]);
    assert.deepEqual(ids('LLM classifier failed (fail closed → high): timeout'), [['ai-failed', '']]);
    assert.deepEqual(ids('LLM concern: touches money'), [['ai-concern', 'touches money']]);
    assert.deepEqual(ids('PR has no changed files; using default tier'), [['no-files', '']]);
    assert.deepEqual(ids('diff truncated; content checks saw only the first part'), [['truncated', '']]);
  });
});
