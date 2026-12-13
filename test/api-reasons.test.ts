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
});
