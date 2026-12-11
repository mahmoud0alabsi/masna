import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ProjectConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { EnforceState } from '../src/enforce/state.ts';
import { Ledger } from '../src/ledger.ts';
import { RevertStore } from '../src/revert/store.ts';
import { RevertWatcher } from '../src/revert/watcher.ts';
import { FakeEnforceClient } from './fakes.ts';
import { project } from './helpers.ts';

const HOUR = 3600_000;
const MERGED_AT = Date.parse('2026-12-11T10:00:00Z');
const FACTORY = 'software-factory[bot]';
const ACTIONS = 'https://github.com/acme/web/actions/runs/77/job/1';

interface Opts {
  mode?: ProjectConfig['mode'];
  auto?: boolean;
  revert?: 'auto' | 'ask' | 'off';
  conflict?: boolean;
  actions?: boolean;
}

/** PR 7 merged as m7 on top of b7; `test` passed on b7 and failed on m7. */
async function setup(o: Opts = {}) {
  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const store = new RevertStore(ledger.db);
  const state = new EnforceState(ledger, {});
  const client = new FakeEnforceClient();
  const p = project('web', { mode: o.mode ?? 'enforce', enforce: { ciChecks: ['test'], ...(o.revert ? { revert: o.revert } : {}) } });
  const auto = o.auto ?? true;
  client.merged(7, { mergeSha: 'm7', mergedBy: auto ? FACTORY : 'ann', author: 'dev' });
  client.parents.set('m7', ['b7', 'f7']);
  client.runs.set('b7', [{ name: 'test', status: 'completed', conclusion: 'success', id: 1 }]);
  client.runs.set('m7', [{ name: 'test', status: 'completed', conclusion: 'failure', id: 5, ...(o.actions === false ? {} : { detailsUrl: ACTIONS }) }]);
  client.tips.set('main', 'm7');
  client.rerunnable.add(77);
  await state.setTier('web', 'low', true, 'me', { graduates: true });
  if (auto) await state.markAuto('web', 7, 'merged');
  let now = MERGED_AT + 10 * 60_000;
  const reverts: any[] = [];
  const gates: number[] = [];
  const told: { pr: number; text: string }[] = [];
  const w = new RevertWatcher({
    store, ledger, state,
    cfg: { home: '/tmp/sf-rev', deployment: 'individual', projects: [p] },
    clientFor: () => client,
    workspace: {
      revert: async (x: any) => {
        reverts.push(x);
        return o.conflict ? { ok: false as const, reason: 'the revert conflicts with later changes' } : { ok: true as const, sha: 'r7' };
      },
    },
    tellTask: async (_p, pr, text) => { told.push({ pr, text }); },
    enqueueGate: async (_p, pr) => { gates.push(pr); },
    tierOf: async () => 'low',
    log: () => {},
    now: () => now,
  });
  const step = () => w.step(p, 7, 'main');
  /** Steps until the watch finishes or `max` steps; returns the statuses seen. */
  const run = async (max = 10) => {
    const seen: string[] = [];
    for (let i = 0; i < max; i++) {
      const d = await step();
      seen.push((await store.get('web', 7))!.status);
      if (d === null) break;
    }
    return seen;
  };
  const rerunFails = () => client.runs.get('m7')!.push({ name: 'test', status: 'completed', conclusion: 'failure', id: 9, detailsUrl: ACTIONS });
  const rerunPasses = () => client.runs.get('m7')!.push({ name: 'test', status: 'completed', conclusion: 'success', id: 9, detailsUrl: ACTIONS });
  return { ledger, store, state, client, p, w, step, run, reverts, gates, told, rerunFails, rerunPasses, setNow: (t: number) => { now = t; }, getNow: () => now };
}

describe('revert watcher', () => {
  it('a factory-alone merge that breaks main, confirmed by a re-run, gets a revert PR that may merge on its own', async () => {
    const s = await setup();
    assert.equal(await s.w.start(s.p, 7, 'main'), true);
    assert.equal((await s.store.get('web', 7))!.beforeSha, 'b7');
    assert.equal((await s.store.get('web', 7))!.auto, true);
    assert.ok((await s.step())! > 0);
    assert.equal((await s.store.get('web', 7))!.status, 'rerun_requested');
    assert.deepEqual(s.client.reruns, [77]);
    assert.ok((await s.step())! > 0, 'the re-run has not reported yet: wait');
    assert.equal((await s.store.get('web', 7))!.status, 'rerun_requested');
    s.rerunFails();
    await s.step();
    const w = (await s.store.get('web', 7))!;
    assert.equal(w.status, 'revert_open');
    assert.equal(w.autoMerge, true);
    assert.equal(w.revertSha, 'r7');
    assert.equal(w.check, 'test');
    assert.equal(s.reverts[0].from, 'b7');
    assert.equal(s.reverts[0].to, 'm7');
    assert.equal(s.reverts[0].branch, 'factory/revert-7');
    assert.equal(s.reverts[0].base, 'main');
    const opened = s.client.opened[0];
    assert.equal(opened.title, 'Revert "PR 7"');
    assert.match(opened.body, /^This reverts #7\./);
    assert.match(opened.body, /test/);
    assert.equal(opened.head, 'factory/revert-7');
    assert.equal(w.revertPr, opened.number);
    assert.deepEqual(s.gates, [opened.number], 'the gate judges the revert');
    assert.equal((await s.state.tiersOn('web')).size, 0, 'tier dropped back as soon as blame was established');
    assert.match(s.client.comments.find((c) => c.pr === 7)!.body, /test/);
    assert.ok(s.told.some((t) => t.pr === 7));
    assert.deepEqual(s.client.reviewRequests, [{ pr: opened.number, logins: ['dev'] }], 'the author; the factory itself is not asked');
    const types = (await s.ledger.events({ project: 'web' })).map((e) => e.type);
    assert.ok(types.includes('revert.rerun_requested') && types.includes('revert.revert_open'));
  });

  it('a person\'s merge gets a revert PR for people, never merged by the factory', async () => {
    const s = await setup({ auto: false });
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunFails();
    await s.step();
    const w = (await s.store.get('web', 7))!;
    assert.equal(w.status, 'revert_open');
    assert.equal(w.autoMerge, false);
    assert.deepEqual(s.client.reviewRequests[0].logins, ['dev', 'ann']);
    assert.match(s.client.comments.find((c) => c.pr === 7)!.body, /@dev/);
  });

  it('revert: ask hands even the factory\'s own merge to people', async () => {
    const s = await setup({ revert: 'ask' });
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunFails();
    await s.step();
    assert.equal((await s.store.get('web', 7))!.autoMerge, false);
  });

  it('a check that passes on re-run is a flake and the watch ends clean', async () => {
    const s = await setup();
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunPasses();
    assert.equal(await s.step(), null);
    const w = (await s.store.get('web', 7))!;
    assert.equal(w.status, 'clean');
    assert.match(w.reason!, /re-run/);
    assert.equal(s.client.opened.length, 0);
    assert.equal(s.client.comments.length, 0);
    assert.equal((await s.state.tiersOn('web')).size, 1, 'nothing dropped back');
  });

  it('other CI is confirmed by the next commit on main', async () => {
    const s = await setup({ actions: false });
    await s.w.start(s.p, 7, 'main');
    assert.ok((await s.step())! > 0, 'no next commit yet: wait');
    assert.equal((await s.store.get('web', 7))!.status, 'watching');
    assert.deepEqual(s.client.reruns, []);
    s.client.history.set('main', [{ sha: 'c8', parent: 'm7' }]);
    s.client.tips.set('main', 'c8');
    s.client.runs.set('c8', [{ name: 'test', status: 'completed', conclusion: 'failure', id: 7 }]);
    await s.step();
    assert.equal((await s.store.get('web', 7))!.status, 'revert_open');
    assert.equal((await s.store.get('web', 7))!.autoMerge, false, 'not clear-cut without a re-run: a person merges it');
  });

  it('an Actions check the factory may not re-run falls back to the next commit', async () => {
    const s = await setup();
    s.client.rerunnable.clear();
    await s.w.start(s.p, 7, 'main');
    await s.step();
    assert.equal((await s.store.get('web', 7))!.status, 'watching');
    s.client.history.set('main', [{ sha: 'c8', parent: 'm7' }]);
    s.client.runs.set('c8', [{ name: 'test', status: 'completed', conclusion: 'failure', id: 7 }]);
    await s.step();
    assert.equal((await s.store.get('web', 7))!.status, 'revert_open');
    assert.equal((await s.store.get('web', 7))!.autoMerge, false);
  });

  it('never confirmed inside the window: one comment, nothing else', async () => {
    const s = await setup({ actions: false });
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.setNow(MERGED_AT + 25 * HOUR);
    assert.equal(await s.step(), null);
    assert.equal((await s.store.get('web', 7))!.status, 'unconfirmed');
    assert.equal(s.client.comments.length, 1);
    assert.equal(s.client.comments[0].pr, 7);
    assert.equal(s.client.opened.length, 0);
    assert.equal((await s.state.tiersOn('web')).size, 1);
  });

  it('no result before the merge skips', async () => {
    const s = await setup();
    s.client.runs.set('b7', [{ name: 'test', status: 'completed', conclusion: 'cancelled', id: 1 }]);
    await s.w.start(s.p, 7, 'main');
    assert.equal(await s.step(), null);
    const w = (await s.store.get('web', 7))!;
    assert.equal(w.status, 'skipped');
    assert.match(w.reason!, /no result for test before the merge/);
    assert.equal(s.client.comments.length + s.client.opened.length + s.client.reruns.length, 0);
  });

  it('a merge whose checks pass ends clean', async () => {
    const s = await setup();
    s.client.runs.set('m7', [{ name: 'test', status: 'completed', conclusion: 'success', id: 5 }]);
    await s.w.start(s.p, 7, 'main');
    assert.equal(await s.step(), null);
    assert.equal((await s.store.get('web', 7))!.status, 'clean');
  });

  it('fixed forward before opening', async () => {
    const s = await setup();
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunFails();
    s.client.tips.set('main', 'fix');
    s.client.runs.set('fix', [{ name: 'test', status: 'completed', conclusion: 'success', id: 11 }]);
    assert.equal(await s.step(), null);
    const w = (await s.store.get('web', 7))!;
    assert.equal(w.status, 'skipped');
    assert.match(w.reason!, /fixed forward/);
    assert.equal(s.client.opened.length, 0);
    assert.equal(s.reverts.length, 0);
  });

  it('fixed forward while the revert is open', async () => {
    const s = await setup();
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunFails();
    await s.step();
    const revertPr = (await s.store.get('web', 7))!.revertPr!;
    s.client.tips.set('main', 'fix');
    s.client.runs.set('fix', [{ name: 'test', status: 'completed', conclusion: 'success', id: 11 }]);
    assert.equal(await s.w.verifiedRevert(s.p, revertPr, 'r7', 'main'), false, 'never merged once main is green again');
    assert.equal(await s.step(), null);
    assert.deepEqual(s.client.closed, [revertPr]);
    assert.ok(s.client.comments.some((c) => c.pr === revertPr && /fixed/.test(c.body)));
    assert.match((await s.store.get('web', 7))!.reason!, /fixed forward/);
  });

  it('observe writes nothing to GitHub; advisory only comments', async () => {
    const o = await setup({ mode: 'observe', actions: false });
    await o.w.start(o.p, 7, 'main');
    o.client.history.set('main', [{ sha: 'c8', parent: 'm7' }]);
    o.client.runs.set('c8', [{ name: 'test', status: 'completed', conclusion: 'failure', id: 7 }]);
    assert.equal(await o.step(), null);
    assert.equal((await o.store.get('web', 7))!.status, 'reported');
    assert.equal(o.client.comments.length + o.client.opened.length + o.client.reruns.length, 0);
    assert.ok((await o.ledger.events({ project: 'web' })).some((e) => e.type === 'revert.would_revert'));

    const a = await setup({ mode: 'advisory' });
    await a.w.start(a.p, 7, 'main');
    await a.step();
    a.rerunFails();
    assert.equal(await a.step(), null);
    assert.equal((await a.store.get('web', 7))!.status, 'reported');
    assert.equal(a.client.comments.length, 1);
    assert.match(a.client.comments[0].body, /revert/i);
    assert.equal(a.client.opened.length + a.reverts.length, 0);
  });

  it('a multi-PR merge group is not blamed on one PR', async () => {
    const s = await setup({ actions: false });
    s.client.rules.mergeQueue = true;
    // The queue landed #6 (m6) then #7 (m7) together; CI ran only on the group head.
    s.client.parents.set('m7', ['m6']);
    s.client.parents.set('m6', ['b6']);
    s.client.runs.delete('b7');
    s.client.runs.set('b6', [{ name: 'test', status: 'completed', conclusion: 'success', id: 1 }]);
    s.client.commitPrs.set('m7', [7]);
    s.client.commitPrs.set('m6', [6]);
    s.client.history.set('main', [{ sha: 'c8', parent: 'm7' }]);
    s.client.runs.set('c8', [{ name: 'test', status: 'completed', conclusion: 'failure', id: 7 }]);
    await s.w.start(s.p, 7, 'main');
    assert.equal(await s.step(), null);
    const w = (await s.store.get('web', 7))!;
    assert.equal(w.status, 'reported');
    assert.match(w.reason!, /#6/);
    assert.deepEqual(s.client.comments.map((c) => c.pr).sort(), [6, 7]);
    assert.equal(s.client.opened.length, 0);
    assert.equal((await s.state.tiersOn('web')).size, 0);
  });

  it('a conflicting revert comments instead', async () => {
    const s = await setup({ conflict: true });
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunFails();
    assert.equal(await s.step(), null);
    const w = (await s.store.get('web', 7))!;
    assert.equal(w.status, 'reported');
    assert.match(w.reason!, /conflicts/);
    assert.equal(s.client.opened.length, 0);
    assert.match(s.client.comments[0].body, /conflicts with later changes/);
  });

  it('a revert\'s CI that has not passed after 2 hours is handed to people', async () => {
    const s = await setup();
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunFails();
    await s.step();
    const revertPr = (await s.store.get('web', 7))!.revertPr!;
    s.setNow(s.getNow() + 3 * HOUR);
    assert.ok((await s.step())! > 0);
    assert.equal((await s.store.get('web', 7))!.autoMerge, false);
    assert.ok(s.client.comments.some((c) => c.pr === revertPr && /2 hours/.test(c.body)));
    assert.equal(s.gates.at(-1), revertPr, 're-judged so the check asks for a person');
    assert.equal(await s.w.verifiedRevert(s.p, revertPr, 'r7', 'main'), false);
  });

  it('a merged revert closes the watch and tells the task; a revert closed by a person is not reopened', async () => {
    const s = await setup();
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunFails();
    await s.step();
    const revertPr = (await s.store.get('web', 7))!.revertPr!;
    s.client.pulls.get(revertPr)!.state = 'merged';
    assert.equal(await s.step(), null);
    assert.equal((await s.store.get('web', 7))!.status, 'reverted');
    assert.ok(s.told.some((t) => /merged/.test(t.text)));

    const c = await setup();
    await c.w.start(c.p, 7, 'main');
    await c.step();
    c.rerunFails();
    await c.step();
    const pr2 = (await c.store.get('web', 7))!.revertPr!;
    c.client.pulls.get(pr2)!.state = 'closed';
    assert.equal(await c.step(), null);
    assert.equal((await c.store.get('web', 7))!.status, 'skipped');
    assert.match((await c.store.get('web', 7))!.reason!, /closed/);
    assert.equal(c.client.opened.length, 1);
    assert.equal(await c.w.start(c.p, 7, 'main'), false, 'one watch per merge');
  });

  it('revert off: nothing is watched; a factory revert PR is never itself watched', async () => {
    const off = await setup({ revert: 'off' });
    assert.equal(await off.w.start(off.p, 7, 'main'), false);

    const s = await setup();
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunFails();
    await s.step();
    const revertPr = (await s.store.get('web', 7))!.revertPr!;
    s.client.merged(revertPr, { mergeSha: 'mr', title: 'Revert "PR 7"' });
    assert.equal(await s.w.start(s.p, revertPr, 'main'), false);
    assert.equal(await s.store.get('web', revertPr), null);
  });

  it('a merge older than the watch window is not watched', async () => {
    const s = await setup();
    s.setNow(MERGED_AT + 30 * HOUR);
    assert.equal(await s.w.start(s.p, 7, 'main'), false);
  });

  it('a rebase merge is reverted from before its first commit', async () => {
    const s = await setup();
    s.client.merged(7, { mergeSha: 'm7', mergedBy: FACTORY, commits: 2 });
    s.client.parents.set('m7', ['m7a']);
    s.client.parents.set('m7a', ['b7']);
    s.client.commitPrs.set('m7a', [7]);
    await s.w.start(s.p, 7, 'main');
    assert.equal((await s.store.get('web', 7))!.beforeSha, 'b7');
  });

  it('CI that has not reported on the merge commit yet is waited for, not called clean', async () => {
    const s = await setup();
    s.client.runs.set('m7', []);
    await s.w.start(s.p, 7, 'main');
    assert.ok((await s.step())! > 0);
    assert.equal((await s.store.get('web', 7))!.status, 'watching');
    s.client.runs.set('m7', [{ name: 'test', status: 'completed', conclusion: 'failure', id: 5, detailsUrl: ACTIONS }]);
    await s.step();
    assert.equal((await s.store.get('web', 7))!.status, 'rerun_requested');
  });

  it('with no CI listed, a merge commit with no checks yet is waited for', async () => {
    const s = await setup();
    s.p.enforce!.ciChecks = [];
    s.client.runs.set('m7', []);
    await s.w.start(s.p, 7, 'main');
    assert.ok((await s.step())! > 0);
    assert.equal((await s.store.get('web', 7))!.status, 'watching');
  });

  it('a check still running on the commit before the merge is waited for, not skipped', async () => {
    const s = await setup();
    s.client.runs.set('b7', [{ name: 'test', status: 'in_progress', conclusion: null, id: 1 }]);
    await s.w.start(s.p, 7, 'main');
    assert.ok((await s.step())! > 0);
    assert.equal((await s.store.get('web', 7))!.status, 'watching');
    s.client.runs.set('b7', [{ name: 'test', status: 'completed', conclusion: 'success', id: 1 }]);
    await s.step();
    assert.equal((await s.store.get('web', 7))!.status, 'rerun_requested');
  });

  it('a cancelled re-run falls back to the next commit instead of ending clean', async () => {
    const s = await setup();
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.client.runs.get('m7')!.push({ name: 'test', status: 'completed', conclusion: 'cancelled', id: 9, detailsUrl: ACTIONS });
    await s.step();
    assert.ok((await s.step())! > 0, 'no next commit yet: wait');
    assert.equal((await s.store.get('web', 7))!.status, 'watching');
    s.client.history.set('main', [{ sha: 'c8', parent: 'm7' }]);
    s.client.runs.set('c8', [{ name: 'test', status: 'completed', conclusion: 'failure', id: 11 }]);
    await s.step();
    const w = (await s.store.get('web', 7))!;
    assert.equal(w.status, 'revert_open');
    assert.equal(w.autoMerge, false);
  });

  it('a failure after the revert PR was opened is resumed on retry: no second push, no second PR', async () => {
    const s = await setup();
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunFails();
    s.client.failReviewsOnce = true;
    await assert.rejects(s.step());
    assert.equal((await s.store.get('web', 7))!.status, 'reverting');
    await s.step();
    const w = (await s.store.get('web', 7))!;
    assert.equal(w.status, 'revert_open');
    assert.equal(s.reverts.length, 1, 'pushed once');
    assert.equal(s.client.opened.length, 1, 'one revert PR');
    assert.equal(w.revertPr, s.client.opened[0].number);
    assert.equal(w.revertSha, 'r7');
  });

  it('two steps at once act once', async () => {
    const s = await setup();
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunFails();
    await Promise.all([s.step(), s.step()]);
    assert.equal(s.reverts.length, 1);
    assert.equal(s.client.opened.length, 1);
  });

  it('a long title still fits GitHub\'s 256-character limit', async () => {
    const s = await setup();
    s.client.pulls.get(7)!.title = 'x'.repeat(300);
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunFails();
    await s.step();
    assert.ok(s.client.opened[0].title.length <= 256);
  });

  it('turning revert off stops a watch already running: no GitHub writes', async () => {
    const s = await setup();
    await s.w.start(s.p, 7, 'main');
    s.p.enforce!.revert = 'off';
    assert.equal(await s.step(), null);
    const w = (await s.store.get('web', 7))!;
    assert.equal(w.status, 'skipped');
    assert.match(w.reason!, /turned off/);
    assert.equal(s.client.reruns.length + s.client.opened.length + s.client.comments.length, 0);
  });

  it('verifiedRevert accepts the factory\'s own update of the revert branch from the default branch', async () => {
    const s = await setup();
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunFails();
    await s.step();
    const n = (await s.store.get('web', 7))!.revertPr!;
    s.client.baseOnly.add('r7>r7u');
    assert.equal(await s.w.verifiedRevert(s.p, n, 'r7u', 'main'), true);
    assert.equal(await s.w.verifiedRevert(s.p, n, 'r7x', 'main'), false);
  });

  it('heldRevert: a factory revert that may not merge itself must wait for a person', async () => {
    const s = await setup({ auto: false });
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunFails();
    await s.step();
    const n = (await s.store.get('web', 7))!.revertPr!;
    assert.equal(await s.w.heldRevert(s.p, n, 'r7', 'main'), true);
    assert.equal(await s.w.heldRevert(s.p, 999, 'r7', 'main'), false, 'not a factory revert');
  });

  it('verifiedRevert: only the pushed head, only while open and auto', async () => {
    const s = await setup();
    await s.w.start(s.p, 7, 'main');
    await s.step();
    s.rerunFails();
    await s.step();
    const revertPr = (await s.store.get('web', 7))!.revertPr!;
    assert.equal(await s.w.verifiedRevert(s.p, revertPr, 'r7', 'main'), true);
    assert.equal(await s.w.verifiedRevert(s.p, revertPr, 'someone-else', 'main'), false, 'a revert whose head moved is not verified');
    assert.equal(await s.w.verifiedRevert(s.p, 999, 'r7', 'main'), false);
  });
});
