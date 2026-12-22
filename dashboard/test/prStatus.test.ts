import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { flaggedFiles, prStatus, reasonRows, summary, type PrStatusInput } from '../lib/prStatus.ts';

const base: PrStatusInput = {
  verdict: 'needs_human', tier: 'high', ruleTier: 'high', tripwires: [], reasons: [{ id: 'policy-high' }, { id: 'start', detail: 'dependencies-and-build' }],
  state: 'open', ci: 'failing', approvedBy: null, files: [{ path: 'package.json' }],
};
const said = (p: PrStatusInput) => summary(p).map((s) => s.text).join('');

describe('where a PR stands', () => {
  it('says why it waits for you in one sentence', () => {
    assert.equal(said(base), 'This PR changes package.json. The rule “dependencies-and-build” rates that file high risk, so the factory won’t merge it without you, and right now CI is failing.');
    assert.deepEqual(summary(base).filter((s) => s.tone).map((s) => s.tone), ['file', 'risk', 'bad']);
  });
  it('names the tripwire when one fired', () => {
    const p = { ...base, tripwires: ['database:db/m.sql'], reasons: [{ id: 'database', detail: 'db/m.sql', text: 'schema and data changes' }, { id: 'start', detail: 'default' }], ci: null, files: [{ path: 'db/m.sql' }] };
    assert.equal(said(p), 'This PR changes db/m.sql. It touches schema and data changes (a tripwire), which makes it high risk, so the factory won’t merge it without you.');
    assert.deepEqual([...flaggedFiles(p)], [['db/m.sql', 'Schema and data changes']]);
  });
  it('lists what is left before it can merge', () => {
    const s = prStatus(base);
    assert.equal(s.title, 'Not ready to merge');
    assert.deepEqual(s.checks.map((c) => [c.label, c.mark]), [['Gate decision', 'ok'], ['CI', 'bad'], ['Your approval', 'wait']]);
    assert.equal(s.lead, '2 of 3 left');
    assert.equal(prStatus({ ...base, ci: 'passing' }).title, 'Waiting for you');
  });
  it('puts tripwires first and the policy last, each with its source', () => {
    const rows = reasonRows({ ruleTier: 'high', tripwires: ['auth:src/a.ts'], reasons: [{ id: 'policy-high' }, { id: 'start', detail: 'default' }, { id: 'auth', detail: 'src/a.ts', text: 'PIN lock' }] });
    assert.deepEqual(rows.map((r) => r.kind), ['tripwire', 'rule', 'policy']);
    assert.equal(rows[0].detail, 'src/a.ts');
  });
  it('a merged PR is merged, whatever its old verdict', () => {
    const p = { ...base, state: 'merged', approvedBy: 'sam' };
    assert.equal(prStatus(p).title, 'Merged');
    assert.equal(said(p), 'This PR changed package.json. The rule “dependencies-and-build” rated that file high risk, so it needed a person. It was merged after sam approved it.');
  });
  it('names the failing check, step and error, and says approval happens here', () => {
    const s = prStatus({ ...base, approveHere: true, failing: [{ name: 'check', step: 'Run npm ci', error: 'Missing: date-fns from lock file', url: 'https://x/job/1' }] });
    assert.deepEqual([s.checks[1].text, s.checks[1].detail, s.checks[1].href], ['“npm ci” in check failed', 'Missing: date-fns from lock file', 'https://x/job/1']);
    assert.match(s.checks[2].text, /approve it here with the button below/);
    assert.match(prStatus(base).checks[2].text, /on GitHub/);
  });
  it('covers the other verdicts', () => {
    assert.equal(prStatus({ ...base, verdict: 'blocked' }).title, 'Blocked by CI');
    assert.equal(prStatus({ ...base, verdict: 'pending', ci: 'running' }).title, 'Waiting for CI');
    assert.equal(prStatus({ ...base, verdict: 'would_auto_merge', tier: 'low', ci: 'passing' }).title, 'Merging on its own');
    assert.equal(prStatus({ ...base, approvedBy: 'me' }).title, 'Approved, merging');
    assert.equal(prStatus({ ...base, state: 'closed' }).title, 'Closed without merging');
  });
  it('does not promise a merge on its own when a person has to approve', () => {
    const p = { ...base, verdict: 'would_auto_merge', tier: 'medium', ci: 'passing' as const, approveHere: true, mergesAlone: false };
    const s = prStatus(p);
    assert.deepEqual([s.title, s.tone], ['Waiting for you', 'needs']);
    assert.deepEqual(s.checks.map((c) => [c.label, c.mark]), [['Gate decision', 'ok'], ['CI', 'ok'], ['Your approval', 'wait']]);
    assert.match(s.checks[0].text, /^Medium risk: a person merges it/);
    assert.match(said(p), /waits for you\. CI is passing\.$/);
    assert.equal(prStatus({ ...p, mergesAlone: true }).title, 'Merging on its own');
  });
  it('says CI has finished while the gate is still deciding', () => {
    const p = { ...base, verdict: 'pending' };
    assert.equal(prStatus({ ...p, ci: 'running' }).title, 'Waiting for CI');
    assert.equal(prStatus({ ...p, ci: 'passing' }).title, 'CI passed, deciding');
    assert.equal(prStatus({ ...p, ci: 'failing' }).title, 'CI failed, deciding');
    assert.equal(said({ ...p, ci: 'passing' }), 'This PR changes package.json. CI has finished; the gate is deciding.');
  });
  it('names the approver shortly, not by a full noreply address', () => {
    const s = prStatus({ ...base, approvedBy: '123+sam@users.noreply.github.com' });
    assert.match(s.lead, /^sam approved it here/);
  });
  it('says why GitHub refused the merge, and whether Masna is still trying', () => {
    const refused = { message: 'Base branch was modified.', retrying: true };
    const again = prStatus({ ...base, approvedBy: 'me', refused });
    assert.deepEqual([again.title, again.tone], ['Approved, retrying', 'working']);
    assert.equal(again.lead, 'GitHub refused the merge: Base branch was modified. Masna tries again shortly.');
    const stopped = prStatus({ ...base, approvedBy: 'me', refused: { ...refused, retrying: false } });
    assert.deepEqual([stopped.title, stopped.tone], ['Approved, not merged', 'stuck']);
    assert.equal(stopped.lead, 'GitHub refused the merge: Base branch was modified. Masna stopped retrying. Fix the cause, then press “Check again”.');
    assert.equal(prStatus({ ...base, verdict: 'would_auto_merge', refused: { ...refused, retrying: false } }).title, 'Not merged');
    assert.equal(prStatus({ ...base, state: 'merged', refused }).title, 'Merged');
  });
});
