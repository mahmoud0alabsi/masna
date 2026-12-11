import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CheckRunInfo, StatusInfo } from '../src/enforce/check.ts';
import { blame, checkOn, watchedNames } from '../src/revert/blame.ts';
import { RevertStore } from '../src/revert/store.ts';
import { Ledger } from '../src/ledger.ts';
import { BACKENDS } from './helpers.ts';

const run = (name: string, conclusion: string | null, o: Partial<CheckRunInfo> = {}): CheckRunInfo => ({
  name, status: conclusion === null ? 'in_progress' : 'completed', conclusion, id: 1, ...o,
});
const R = (runs: CheckRunInfo[], statuses: StatusInfo[] = []) => ({ runs, statuses });

describe('revert: blame rules', () => {
  it('a check that fails after the merge and passed before is to blame', () => {
    const v = blame(['test'], R([run('test', 'failure', { detailsUrl: 'https://ci/x' })]), R([run('test', 'success')]));
    assert.equal(v.verdict, 'failing');
    assert.equal(v.check, 'test');
    assert.equal(v.url, 'https://ci/x');
  });

  it('a check that failed before too, or never ran before, cannot be told', () => {
    assert.equal(blame(['test'], R([run('test', 'failure')]), R([run('test', 'failure')])).verdict, 'cannot_tell');
    assert.equal(blame(['test'], R([run('test', 'failure')]), R([])).verdict, 'cannot_tell');
  });

  it('still running on the merge commit is pending; all green is clean', () => {
    assert.equal(blame(['test', 'lint'], R([run('test', 'success'), run('lint', null)]), R([run('test', 'success'), run('lint', 'success')])).verdict, 'pending');
    assert.equal(blame(['test'], R([run('test', 'success')]), R([run('test', 'success')])).verdict, 'clean');
  });

  it('a failing check wins over one still running', () => {
    const v = blame(['lint', 'test'], R([run('lint', null), run('test', 'timed_out')]), R([run('test', 'success'), run('lint', 'success')]));
    assert.equal(v.verdict, 'failing');
    assert.equal(v.check, 'test');
  });

  it('watched checks: the listed CI, else everything but the factory\'s own check', () => {
    const runs = [run('software-factory/gate', 'success'), run('test', 'success')];
    assert.deepEqual(watchedNames(['lint'], runs, []), ['lint']);
    assert.deepEqual(watchedNames([], runs, [{ context: 'ci/legacy', state: 'success' }]), ['test', 'ci/legacy']);
  });

  it('an Actions check carries its run id', () => {
    const r = checkOn('test', [run('test', 'failure', { detailsUrl: 'https://github.com/a/b/actions/runs/77/job/9' })], []);
    assert.deepEqual(r, { state: 'failure', url: 'https://github.com/a/b/actions/runs/77/job/9', actionsRunId: 77 });
  });

  it('cancelled or skipped counts as no result; the latest run of a name wins', () => {
    assert.equal(checkOn('test', [run('test', 'cancelled')], []).state, 'none');
    assert.equal(checkOn('test', [run('test', 'skipped')], []).state, 'none');
    assert.equal(checkOn('test', [run('test', 'failure', { id: 1 }), run('test', 'success', { id: 2 })], []).state, 'success');
    assert.equal(checkOn('ci', [], [{ context: 'ci', state: 'error' }]).state, 'failure');
    assert.equal(checkOn('ci', [], [{ context: 'ci', state: 'pending' }]).state, 'pending');
    assert.equal(checkOn('ci', [], []).state, 'none');
  });
});

for (const [name, make] of BACKENDS) {
  describe(`revert store (${name})`, () => {
    it('one watch per merge, updates and open listing', async () => {
      const ledger = await Ledger.open(await make());
      const s = new RevertStore(ledger.db);
      const base = { project: 'web', title: 'PR 7', mergeSha: 'm'.repeat(40), beforeSha: 'b'.repeat(40), mergedAt: '2026-12-11T00:00:00Z', auto: true };
      assert.equal(await s.start({ ...base, pr: 7 }), true);
      assert.equal(await s.start({ ...base, pr: 7 }), false);
      await s.start({ ...base, pr: 8, auto: false });
      const w = (await s.get('web', 7))!;
      assert.equal(w.status, 'watching');
      assert.equal(w.auto, true);
      assert.equal(w.autoMerge, false);
      await s.update('web', 7, { status: 'revert_open', revertPr: 12, autoMerge: true, check: 'test' });
      await s.update('web', 8, { status: 'clean' });
      assert.deepEqual((await s.open()).map((x) => x.pr), [7]);
      assert.deepEqual((await s.open('other')).map((x) => x.pr), []);
      const back = (await s.byRevertPr('web', 12))!;
      assert.equal(back.pr, 7);
      assert.equal(back.autoMerge, true);
      assert.equal(back.check, 'test');
      assert.equal((await s.recent('web')).length, 2);
    });
  });
}
