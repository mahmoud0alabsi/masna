import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runGate } from '../src/gate.ts';
import { Ledger } from '../src/ledger.ts';
import { buildReport, findRevert, syncOutcomes } from '../src/outcomes.ts';
import { parsePolicy, policyHash } from '../src/policy.ts';
import { BACKENDS, examplePolicyText, FakeHost, file, pr, project } from './helpers.ts';

const loaded = { policy: parsePolicy(examplePolicyText), hash: policyHash(examplePolicyText), source: 'test' };

for (const [name, makeDb] of BACKENDS) {
  const open = async () => Ledger.open(await makeDb());

  describe(`ledger (${name})`, () => {
    it('records once per (PR, head SHA, policy) and keeps the latest per PR', async () => {
      const ledger = await open();
      const host = new FakeHost();
      host.prs.set(1, pr([file('docs/a.md')]));
      const d = await runGate({ project: project('web'), host, prNumber: 1, loaded });
      assert.equal(await ledger.recordDecision(d), true);
      assert.equal(await ledger.recordDecision(d), false); // same SHA + policy → dedup

      host.prs.set(1, pr([file('src/a.ts')], { headSha: 'c'.repeat(40) })); // new push
      await ledger.recordDecision(await runGate({ project: project('web'), host, prNumber: 1, loaded }));
      const latest = await ledger.latestDecisions('web');
      assert.equal(latest.length, 1);
      assert.equal(latest[0].headSha, 'c'.repeat(40));
      assert.equal(latest[0].verdict, 'needs_human');
      assert.equal((await ledger.decisionHistory('web', 1)).length, 2);
      assert.equal((await ledger.decisionFacts(latest[0].id))?.files[0].path, 'src/a.ts');
      await ledger.close();
    });

    it('replaces the verdict when the same head is judged again after CI changed', async () => {
      const ledger = await open();
      const host = new FakeHost();
      host.prs.set(1, pr([file('docs/a.md')], { checks: 'pending' }));
      const first = await runGate({ project: project('web'), host, prNumber: 1, loaded });
      assert.equal(first.verdict, 'pending');
      assert.equal(await ledger.recordDecision(first), true);
      host.prs.set(1, pr([file('docs/a.md')], { checks: 'success' }));
      const again = await runGate({ project: project('web'), host, prNumber: 1, loaded });
      assert.notEqual(again.verdict, 'pending');
      assert.equal(await ledger.recordDecision(again), true, 'CI finished: the stored verdict changes');
      assert.equal(await ledger.recordDecision(again), false);
      const latest = await ledger.latestDecisions('web');
      assert.equal(latest[0].verdict, again.verdict);
      assert.equal((await ledger.decisionHistory('web', 1)).length, 1, 'one row per head and policy');
      const ev = (await ledger.events({ project: 'web', limit: 10 })).filter((e) => e.type === 'gate.decision');
      assert.equal(ev.length, 2);
      assert.equal(ev.some((e) => e.payload.was === 'pending'), true);
      await ledger.close();
    });

    it('keeps projects isolated', async () => {
      const ledger = await open();
      const host = new FakeHost();
      host.prs.set(1, pr([file('docs/a.md')]));
      await ledger.recordDecision(await runGate({ project: project('web'), host, prNumber: 1, loaded }));
      await ledger.recordDecision(await runGate({ project: project('api'), host, prNumber: 1, loaded }));
      assert.equal((await ledger.latestDecisions('web')).length, 1);
      assert.equal((await ledger.latestDecisions('api')).length, 1);
      assert.equal((await ledger.latestDecisions()).length, 2);
      await ledger.close();
    });

    it('detects tampering in the event hash chain', async () => {
      const ledger = await open();
      const host = new FakeHost();
      for (const n of [1, 2, 3]) {
        host.prs.set(n, pr([file('docs/a.md')], { number: n }));
        await ledger.recordDecision(await runGate({ project: project('web'), host, prNumber: n, loaded }));
      }
      assert.deepEqual(await ledger.verify(), { ok: true, events: 3 });
      await ledger.db.query(`UPDATE events SET payload = replace(payload, 'would_auto_merge', 'needs_human') WHERE seq = 2`);
      const v = await ledger.verify();
      assert.equal(v.ok, false);
      assert.equal(v.brokenAt, 2);
      await ledger.close();
    });

    it('queues jobs durably: dedups, claims in order, retries with backoff, then fails', async () => {
      const ledger = await open();
      const a = await ledger.enqueue('web', 1, 'gate', 'webhook: opened');
      assert.ok(a);
      assert.equal(await ledger.enqueue('web', 1, 'gate', 'webhook: synchronize'), null); // already queued
      assert.ok(await ledger.enqueue('web', 1, 'outcome', 'webhook: closed')); // different kind
      await ledger.enqueue('web', 2, 'gate', 'later', 60_000); // not due yet

      const j1 = await ledger.claimNext();
      assert.equal(j1?.id, a);
      assert.equal(j1?.status, 'running');
      assert.equal(j1?.attempts, 1);
      // While running, a new event for the same PR can queue again (the PR may have changed).
      assert.ok(await ledger.enqueue('web', 1, 'gate', 'webhook: synchronize'));

      // PR 1 already has a job running, so its other jobs wait; PR 2 is not due.
      assert.equal(await ledger.claimNext(), null);

      await ledger.failJob(j1!, 'GitHub 502', 2); // attempt 1 of 2 → requeued with delay
      const j2 = await ledger.claimNext();
      assert.equal(j2?.kind, 'outcome');
      await ledger.completeJob(j2!.id);
      const counts = await ledger.jobCounts();
      assert.equal(counts.done, 1);
      assert.equal(counts.queued, 3);
      await ledger.failJob({ ...j1!, attempts: 2 }, 'GitHub 502', 2); // out of attempts
      assert.equal((await ledger.jobCounts()).failed, 1);
      assert.equal((await ledger.recentJobs()).find((j) => j.id === a)?.lastError, 'GitHub 502');
      await ledger.close();
    });

    it('claims by lane: task jobs only in the agents lane, never two at once for the same task or PR', async () => {
      const ledger = await open();
      await ledger.enqueue('web', 7, 'task', 'new task');
      await ledger.enqueue('web', 7, 'gate', 'PR 7'); // PR 7 and task 7 are different things
      await ledger.enqueue('web', 8, 'gate', 'PR 8');
      const agent = await ledger.claimNext('agents');
      assert.equal(agent?.kind, 'task');
      assert.equal(await ledger.claimNext('agents'), null);
      const a = await ledger.claimNext('jobs');
      const b = await ledger.claimNext('jobs');
      assert.deepEqual([a?.prNumber, b?.prNumber].sort(), [7, 8]);
      await ledger.enqueue('web', 7, 'task', 'changed again');
      assert.equal(await ledger.claimNext('agents'), null, 'task 7 is still running');
      await ledger.completeJob(agent!.id);
      assert.equal((await ledger.claimNext('agents'))?.prNumber, 7);
      assert.equal((await ledger.jobsIn('running')).length, 3);
      await ledger.close();
    });

    it('stores advisory reports per PR and channel, and logs them in the chain', async () => {
      const ledger = await open();
      assert.equal(await ledger.getReport('web', 1, 'comment'), null);
      await ledger.saveReport({ project: 'web', prNumber: 1, channel: 'comment', headSha: 'a1', externalId: '99', verdict: 'needs_human' });
      await ledger.saveReport({ project: 'web', prNumber: 1, channel: 'comment', headSha: 'b2', externalId: '99', verdict: 'would_auto_merge' });
      const r = await ledger.getReport('web', 1, 'comment');
      assert.equal(r?.headSha, 'b2');
      assert.equal(r?.externalId, '99');
      const ev = await ledger.events();
      assert.equal(ev.length, 2);
      assert.equal(ev[0].type, 'report.posted');
      assert.equal((await ledger.verify()).ok, true);
      await ledger.close();
    });

    it('syncs outcomes and graduates a tier only with enough clean, settled PRs', async () => {
      const ledger = await open();
      const host = new FakeHost();
      for (let n = 1; n <= 30; n++) {
        host.prs.set(n, pr([file(`docs/p${n}.md`)], { number: n, title: `Docs ${n}`, state: 'merged' }));
        host.merged.push({ number: n, title: `Docs ${n}`, state: 'merged', mergedAt: '2026-12-02T00:00:00Z' });
        host.reviews.set(n, [{ user: 'lead', state: 'APPROVED', submittedAt: '2026-12-02T00:00:00Z' }]);
      }
      for (let n = 1; n <= 30; n++) await ledger.recordDecision(await runGate({ project: project('web'), host, prNumber: n, loaded }));
      const lowTier = async () =>
        buildReport('web', await ledger.latestDecisions('web'), await ledger.outcomes('web')).tiers.find((t) => t.tier === 'low')!;

      await syncOutcomes('web', host, ledger);
      let low = await lowTier();
      assert.equal(low.settled, 30);
      assert.equal(low.graduates, true);

      // One human objection out of 30 (3.3%) blocks graduation.
      host.reviews.set(4, [{ user: 'lead', state: 'CHANGES_REQUESTED', submittedAt: '2026-12-02T00:00:00Z' }]);
      await syncOutcomes('web', host, ledger);
      low = await lowTier();
      assert.equal(low.objections, 1);
      assert.equal(low.graduates, false);
      assert.match(low.why, /objection rate 3\.3%/);

      // A revert also blocks graduation.
      host.reviews.set(4, []);
      host.merged.push({ number: 99, title: 'Revert "Docs 9"', state: 'merged' });
      await syncOutcomes('web', host, ledger);
      low = await lowTier();
      assert.equal(low.reverts, 1);
      assert.equal(low.graduates, false);
      assert.equal((await ledger.verify()).ok, true);
      await ledger.close();
    });
  });
}

describe('revert detection', () => {
  it('finds reverts by GitHub title convention or body reference', () => {
    const merged = [
      { number: 10, title: 'Revert "Fix header"', state: 'merged' as const },
      { number: 11, title: 'revert broken cache', state: 'merged' as const, body: 'Reverts #7' },
      { number: 12, title: 'Unrelated', state: 'merged' as const, body: 'see #70' },
    ];
    assert.equal(findRevert({ number: 5, title: 'Fix header' }, merged), 10);
    assert.equal(findRevert({ number: 7, title: 'Cache' }, merged), 11);
    assert.equal(findRevert({ number: 70, title: 'Other' }, merged), undefined); // "#70" without revert title
  });
});
