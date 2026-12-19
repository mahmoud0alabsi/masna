import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { enforceDoctor, parseEnforceCommand, parseKillCommand, recentChecks, runEnforce, type EnforceProbe } from '../src/cli-enforce.ts';
import { SqliteDb } from '../src/db.ts';
import { EnforceState, graduationReport } from '../src/enforce/state.ts';
import type { BranchRules } from '../src/enforce/protection.ts';
import { Ledger } from '../src/ledger.ts';
import { parsePolicy } from '../src/policy.ts';
import { project } from './helpers.ts';

describe('masna enforce / kill arguments', () => {
  it('parses show, --auto, --human and --force', () => {
    assert.deepEqual(parseEnforceCommand(['web'], {}), { show: 'web' });
    assert.deepEqual(parseEnforceCommand(['web'], { auto: 'low' }), { project: 'web', tier: 'low', on: true, force: false });
    assert.deepEqual(parseEnforceCommand(['web'], { human: 'medium', force: true }), { project: 'web', tier: 'medium', on: false, force: true });
  });
  it('refuses bad input with the usage line', () => {
    assert.throws(() => parseEnforceCommand([], {}), /usage: masna enforce/);
    assert.throws(() => parseEnforceCommand(['web'], { auto: 'high' }), /low or medium/);
    assert.throws(() => parseEnforceCommand(['web'], { auto: 'low', human: 'low' }), /either --auto or --human/);
  });
  it('kill on|off with and without a project', () => {
    assert.deepEqual(parseKillCommand('on', []), { on: true, project: '*' });
    assert.deepEqual(parseKillCommand('off', ['web']), { on: false, project: 'web' });
    assert.throws(() => parseKillCommand('maybe', []), /usage: masna kill on\|off/);
  });
});

describe('masna enforce: switching tiers', () => {
  const policy = parsePolicy('version: 1\nauto_merge:\n  low: auto\n  medium: auto\n');
  const setup = async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const state = new EnforceState(ledger, {});
    return { ledger, state, report: await graduationReport(ledger, state, 'web') };
  };

  it('--auto low refuses an ungraduated tier and says why', async () => {
    const s = await setup();
    await assert.rejects(() => runEnforce({ project: 'web', tier: 'low', on: true, force: false }, { ...s, policy, actor: 'me' }), /has not graduated yet.*needs ≥30 settled PRs/s);
    assert.equal((await s.state.tiersOn('web')).size, 0);
  });

  it('--force records the override', async () => {
    const s = await setup();
    assert.match(await runEnforce({ project: 'web', tier: 'low', on: true, force: true }, { ...s, policy, actor: 'me' }), /low tier of web now auto-merges/);
    const ev = (await s.ledger.events({ project: 'web' }))[0];
    assert.deepEqual(ev.payload, { tier: 'low', by: 'me', forced: true });
  });

  it('--human switches a tier off', async () => {
    const s = await setup();
    await runEnforce({ project: 'web', tier: 'low', on: true, force: true }, { ...s, policy, actor: 'me' });
    assert.match(await runEnforce({ project: 'web', tier: 'low', on: false, force: false }, { ...s, policy, actor: 'me' }), /needs a person/);
    assert.equal((await s.state.tiersOn('web')).size, 0);
  });
});

describe('masna doctor: enforce', () => {
  const rules: BranchRules = { requiredChecks: [{ context: 'masna/gate', appId: 42 }, { context: 'test', appId: null }], requiredReviews: 0, strict: true, mergeQueue: false, allowAutoMerge: false, readable: { classic: true } };
  const env = { MASNA_APP_ID: '42', MASNA_APP_PRIVATE_KEY: 'k' };
  const probe = (o: Partial<EnforceProbe> = {}): EnforceProbe => ({ rules, login: 'masna[bot]', appId: 42, seenChecks: ['test'], groupChecks: null, ...o });
  const p = project('web', { mode: 'enforce', enforce: { ciChecks: ['test'] } });

  it('all good has no fix lines', () => {
    const r = enforceDoctor(p, env, probe());
    assert.deepEqual(r.fix, []);
    assert.deepEqual(r.warn, []);
    assert.ok(r.ok.some((l) => /signed in as masna\[bot\]/.test(l)));
  });
  it('a missing actions: write permission is a warning: failures are then confirmed by the next commit', () => {
    assert.match(enforceDoctor(p, env, probe({ actionsWrite: false })).warn.join(), /actions: write/);
    assert.deepEqual(enforceDoctor(p, env, probe({ actionsWrite: null })).warn, [], 'unknown (token identity): no warning');
    assert.deepEqual(enforceDoctor(project('web', { mode: 'enforce', enforce: { ciChecks: ['test'], revert: 'off' } }), env, probe({ actionsWrite: false })).warn, []);
  });
  it('the testing allowance turns missing branch rules into a warning, in gate style', () => {
    const none: BranchRules = { requiredChecks: [], requiredReviews: 0, strict: false, mergeQueue: false, allowAutoMerge: false, readable: { classic: true } };
    const allowed = project('web', { mode: 'enforce', allowUnprotectedBranch: true, enforce: { ciChecks: ['test'] } });
    const r = enforceDoctor(allowed, env, probe({ rules: none }));
    assert.deepEqual(r.fix, []);
    assert.ok(r.warn.some((w) => /no branch rules/.test(w) && /testing/.test(w) && /--allow-unprotected-branch off/.test(w)));
    assert.match(enforceDoctor(p, env, probe({ rules: none })).fix.join(), /Require the status check/, 'without the allowance it stays a fix line');
  });

  it('missing env vars are fix lines', () => {
    assert.match(enforceDoctor(p, {}, probe()).fix.join(), /MASNA_APP_ID, MASNA_APP_PRIVATE_KEY/);
  });
  it('branch rules that do not match the style are fix lines', () => {
    assert.match(enforceDoctor(p, env, probe({ rules: { ...rules, requiredReviews: 1 } })).fix.join(), /Turn off required reviews/);
    assert.match(enforceDoctor(p, env, probe({ rules: new Error('403') })).fix.join(), /cannot read the branch rules: 403/);
  });
  it('no listed CI is a fix line that suggests what protection requires today', () => {
    assert.match(enforceDoctor(project('web', { mode: 'enforce' }), env, probe()).fix.join(), /--ci-check test/);
  });
  it('a token identity warns that the check cannot be pinned', () => {
    const t = project('web', { mode: 'enforce', enforce: { identity: 'token', tokenEnv: 'T', ciChecks: ['test'] } });
    assert.match(enforceDoctor(t, { T: 'x' }, probe({ appId: null })).warn.join(), /cannot be pinned/);
  });
  it('a listed CI check never seen on recent PRs warns', () => {
    assert.match(enforceDoctor(p, env, probe({ seenChecks: [] })).warn.join(), /"test" was not seen/);
  });
  it('looks at merged PRs for a listed check the open ones did not run', async () => {
    const asked: string[] = [];
    const host = { listPullRequests: async (state: 'open' | 'merged') => (asked.push(state), state === 'merged' ? [{ number: 23, title: 'old', state, headSha: 'm1' }] : []) };
    const names = async (sha: string) => (sha === 'm1' ? ['check'] : []);
    assert.deepEqual(await recentChecks(host, names, ['check']), ['check']);
    assert.deepEqual(asked, ['open', 'merged']);
    asked.length = 0;
    await recentChecks({ listPullRequests: async (state) => (asked.push(state), [{ number: 24, title: 'new', state, headSha: 'm1' }]) }, names, ['check']);
    assert.deepEqual(asked, ['open'], 'no need to look further once every listed check was seen');
  });
  it('with a merge queue, a listed check never seen on group commits warns', () => {
    assert.match(enforceDoctor(p, env, probe({ rules: { ...rules, mergeQueue: true }, groupChecks: [] })).warn.join(), /merge_group/);
  });
  it('classic protection that cannot be read warns', () => {
    assert.match(enforceDoctor(p, env, probe({ rules: { ...rules, readable: { classic: false } } })).warn.join(), /Administration: read/);
  });
  it('a project that left enforce is told the requirement can go', () => {
    assert.match(enforceDoctor(project('web', { enforce: {} }), env, probe()).warn.join(), /still require masna\/gate/);
  });
});

describe('doctor: dashboard bundle', () => {
  it('warns when the dashboard is not built or is stale', async () => {
    const { dashboardBundleCheck } = await import('../src/api/static.ts');
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-bundle-'));
    const src = path.join(root, 'app');
    fs.mkdirSync(path.join(src, 'p'), { recursive: true });
    fs.writeFileSync(path.join(src, 'p', 'page.tsx'), 'x');
    const empty = path.join(root, 'empty');
    fs.mkdirSync(empty);
    assert.match(dashboardBundleCheck(empty, src).message, /not built/);
    assert.equal(dashboardBundleCheck(empty, src).ok, false);
    const out = path.join(root, 'out');
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, 'index.html'), '<p>');
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(out, 'index.html'), old, old);
    assert.match(dashboardBundleCheck(out, src).message, /older than its source/);
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(path.join(out, 'index.html'), later, later);
    assert.equal(dashboardBundleCheck(out, src).ok, true);
  });
});
