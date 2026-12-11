import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EnforceState } from '../src/enforce/state.ts';
import { Ledger } from '../src/ledger.ts';
import { parsePolicy } from '../src/policy.ts';
import { BACKENDS } from './helpers.ts';

for (const [name, open] of BACKENDS) {
  describe(`enforce state (${name})`, () => {
    const setup = async (env: Record<string, string> = {}) => {
      const ledger = await Ledger.open(await open());
      return { ledger, st: new EnforceState(ledger, env) };
    };

    it('tiers start off and switch on only when graduated', async () => {
      const { st } = await setup();
      assert.equal((await st.tiersOn('web')).size, 0);
      const r = await st.setTier('web', 'low', true, 'me', { graduates: false });
      assert.equal(r.ok, false);
      assert.match(r.ok ? '' : r.reason, /has not graduated/);
      assert.deepEqual(await st.setTier('web', 'low', true, 'me', { graduates: true }), { ok: true });
      assert.ok((await st.tiersOn('web')).has('low'));
      assert.equal((await st.tiersOn('api')).size, 0, 'per project');
      await st.setTier('web', 'low', false, 'me');
      assert.equal((await st.tiersOn('web')).size, 0);
    });

    it('force overrides graduation and is recorded', async () => {
      const { st, ledger } = await setup();
      assert.deepEqual(await st.setTier('web', 'medium', true, 'me', { graduates: false, force: true }), { ok: true });
      const ev = (await ledger.events({ project: 'web' }))[0];
      assert.equal(ev.type, 'enforce.tier_on');
      assert.deepEqual(ev.payload, { tier: 'medium', by: 'me', forced: true });
    });

    it('high can never be switched on, nor a tier the policy marks human', async () => {
      const { st } = await setup();
      const high = await st.setTier('web', 'high', true, 'me', { graduates: true, force: true });
      assert.match(high.ok ? '' : high.reason, /high/);
      const policy = parsePolicy('version: 1\nauto_merge:\n  low: human\n');
      const r = await st.setTier('web', 'low', true, 'me', { graduates: true, force: true, policy });
      assert.match(r.ok ? '' : r.reason, /policy/);
    });

    it('global, project and env kill switches', async () => {
      const { st } = await setup();
      assert.equal((await st.killed('web')).on, false);
      await st.setKill('web', true, 'me');
      assert.deepEqual({ ...(await st.killed('web')), at: undefined }, { on: true, scope: 'project', by: 'me', at: undefined });
      assert.equal((await st.killed('api')).on, false);
      await st.setKill('web', false, 'me');
      await st.setKill('*', true, 'ops');
      assert.equal((await st.killed('api')).scope, 'global');
      const env = await setup({ FACTORY_KILL_SWITCH: '1' });
      assert.deepEqual(await env.st.killed('web'), { on: true, scope: 'env' });
    });

    it('drop-back turns the tier off once and records since', async () => {
      const { st, ledger } = await setup();
      await st.setTier('web', 'low', true, 'me', { graduates: true });
      assert.equal(await st.dropBack('web', 'low', 'PR #4 was reverted', 4), true);
      assert.equal(await st.dropBack('web', 'low', 'again', 4), false);
      assert.equal((await st.tiersOn('web')).size, 0);
      const since = await st.since('web', 'low');
      assert.ok(since);
      assert.deepEqual((await st.dropBacks('web')).map((d) => [d.tier, d.pr, d.why]), [['low', 4, 'PR #4 was reverted']]);
      assert.equal((await ledger.events({ project: 'web' }))[0].type, 'enforce.drop_back');
      await st.setTier('web', 'low', true, 'me', { graduates: true });
      assert.deepEqual(await st.dropBacks('web'), [], 're-enabling clears the banner');
      assert.equal(await st.since('web', 'low'), since, 'but graduation still counts from the drop-back');
    });

    it('auto-merged PRs are remembered', async () => {
      const { st } = await setup();
      await st.markAuto('web', 7, 'merged');
      await st.markAuto('web', 7, 'enqueued');
      await st.markAuto('web', 9, 'auto_merge_enabled');
      assert.deepEqual([...(await st.autoMerged('web'))].sort(), [7, 9]);
      assert.equal((await st.autoMerged('api')).size, 0);
    });
  });
}
