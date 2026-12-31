import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Actions } from '../src/api/actions.ts';
import { applyConfigPatch, editableOf } from '../src/api/config-edit.ts';
import { loadConfig, type FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { FactoryService } from '../src/service.ts';
import { FakeHost, project } from './helpers.ts';

describe('editing project settings from the dashboard', () => {
  it('applies each field, checks the whole project, and names what changed', () => {
    const p = project('web', { mode: 'observe', agent: { image: 'my/old:1' } });
    const r = applyConfigPatch(p, { mode: 'advisory', agent: { stack: 'python', runner: 'codex' }, enforce: { style: 'reviews', ciChecks: ['test', 'test', ' lint '] } });
    assert.ok('next' in r, JSON.stringify(r));
    assert.equal(r.next.mode, 'advisory');
    assert.deepEqual(r.next.agent, { stack: 'python', runner: 'codex' }, 'a picked stack replaces the hand-set image');
    assert.deepEqual(r.next.enforce?.ciChecks, ['test', 'lint']);
    assert.deepEqual(r.changed.sort(), ['agent', 'enforce', 'mode']);
    assert.equal(p.mode, 'observe', 'the original is untouched');
  });

  it('sets whose pull requests the factory works on, and null goes back to the default', () => {
    const r = applyConfigPatch(project('web'), { prs: 'all' });
    assert.ok('next' in r && r.next.prs === 'all');
    const back = applyConfigPatch(r.next, { prs: null });
    assert.ok('next' in back && back.next.prs === undefined);
    assert.ok('error' in applyConfigPatch(project('web'), { prs: 'others' }));
    assert.equal(editableOf(project('web')).prs, null);
  });

  it('refuses bad values, unknown fields and secrets in place of env var names', () => {
    const p = project('web');
    const err = (patch: unknown) => ('error' in applyConfigPatch(p, patch) ? (applyConfigPatch(p, patch) as { error: string }).error : '');
    assert.match(err({ mode: 'yolo' }), /mode must be one of/);
    assert.match(err({ repo: 'evil/repo' }), /repo cannot be changed/);
    assert.match(err({ tokenEnv: 'ghp_abc123' }), /env var name/);
    assert.match(err({ agent: { stack: 'python', baseImage: 'ubuntu:24.04' } }), /not both/);
    assert.match(err({ agent: { baseImage: 'ubuntu:latest' } }), /latest/);
    assert.match(err({ agent: { image: 'x' } }), /agent.image cannot be changed/);
    assert.match(err({ linear: { team: 'ENG', apiKeyEnv: 'lin_api_secret' } }), /env var name/);
  });

  it('switches enforce mode between the factory\'s bot and a named token', () => {
    const p = project('web', { mode: 'enforce', enforce: { identity: 'token', tokenEnv: 'WEB_MERGE', ciChecks: ['test'] } });
    assert.equal(editableOf(p).enforce.identity, 'token');
    const toApp = applyConfigPatch(p, { enforce: { identity: 'app' } });
    assert.ok('next' in toApp);
    assert.equal(toApp.next.enforce?.identity, undefined, 'the bot is the default');
    assert.equal(toApp.next.enforce?.tokenEnv, undefined);
    assert.deepEqual(toApp.next.enforce?.ciChecks, ['test'], 'other enforce settings stay');
    assert.equal(editableOf(toApp.next).enforce.identity, 'app');
    const back = applyConfigPatch(toApp.next, { enforce: { identity: 'token', tokenEnv: 'OTHER_TOKEN' } });
    assert.ok('next' in back && back.next.enforce?.tokenEnv === 'OTHER_TOKEN');
    assert.ok('error' in applyConfigPatch(p, { enforce: { identity: 'token', tokenEnv: 'ghp_secret' } }));
  });

  it('turns Linear on with defaults and off again', () => {
    const p = project('web');
    const on = applyConfigPatch(p, { linear: { team: 'ENG', label: 'factory' } });
    assert.ok('next' in on);
    assert.equal(on.next.linear?.apiKeyEnv, 'LINEAR_API_KEY');
    assert.ok(on.next.linear?.states);
    const off = applyConfigPatch(on.next, { linear: null });
    assert.ok('next' in off);
    assert.equal(off.next.linear, undefined);
    assert.equal(editableOf(off.next).linear, null);
  });

  it('changes which Linear status each state uses, and an empty one goes back to the default', () => {
    const on = applyConfigPatch(project('web'), { linear: { team: 'ENG' } });
    assert.ok('next' in on);
    const r = applyConfigPatch(on.next, { linear: { states: { plan_review: ' Todo ' } } });
    assert.ok('next' in r, JSON.stringify(r));
    assert.equal(r.next.linear?.states.plan_review, 'Todo');
    assert.equal(r.next.linear?.states.done, 'Done');
    assert.equal(editableOf(r.next).linear?.states.plan_review, 'Todo');
    const back = applyConfigPatch(r.next, { linear: { states: { plan_review: '' } } });
    assert.ok('next' in back && back.next.linear?.states.plan_review === 'Plan review');
    assert.ok('error' in applyConfigPatch(on.next, { linear: { states: { review: 'x' } } }));
    const restart = applyConfigPatch(on.next, { linear: { restartReopened: true } });
    assert.ok('next' in restart && restart.next.linear?.restartReopened === true);
    assert.equal(editableOf(restart.next).linear?.restartReopened, true);
    const off = applyConfigPatch(restart.next, { linear: { restartReopened: false } });
    assert.ok('next' in off && !off.next.linear?.restartReopened);
    assert.ok('error' in applyConfigPatch(on.next, { linear: { states: { done: 3 } } }));
  });

  it('saves to masna.yml and changes the running project, on an individual factory only', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const cfg: FactoryConfig = { home, deployment: 'individual', projects: [project('web', { mode: 'observe' })] };
    const service = new FactoryService(cfg, ledger, { hostFor: () => new FakeHost(), log: () => {}, tasks: null });
    const actions = new Actions({ service, actor: 'me@x', passwordSet: false });
    assert.equal(actions.can().config, true);
    const r = await actions.editConfig('web', { mode: 'advisory', pipeline: true });
    assert.equal(r.ok, true, r.error);
    assert.doesNotMatch(r.note!, /Restart/);
    assert.ok(service.tasks, 'the task pipeline starts without a restart');
    assert.equal(service.project('web')!.mode, 'advisory');
    assert.equal(loadConfig(home).projects[0].mode, 'advisory');
    assert.ok((await ledger.events({ project: 'web', limit: 5 })).some((e) => e.type === 'config.changed'));
    assert.equal((await actions.editConfig('web', { mode: 'nope' })).status, 400);
    assert.equal(loadConfig(home).projects[0].mode, 'advisory', 'a refused change saves nothing');

    // Jobs that gave up go back in the queue once the cause is fixed.
    const id = await ledger.enqueue('web', 999, 'outcome', 'test');
    await ledger.db.query("UPDATE jobs SET status = 'failed', attempts = 5, last_error = 'NEST_EGG_WRITE_TOKEN is not set' WHERE id = $1", [id]);
    assert.equal((await ledger.jobCounts()).failed, 1);
    const retried = await actions.retryFailedJobs('web');
    assert.equal(retried.ok, true);
    assert.equal(retried.note, '1 job back in the queue.');
    assert.equal((await ledger.jobCounts()).failed ?? 0, 0);

    const team = new FactoryService({ ...cfg, deployment: 'team' }, ledger, { hostFor: () => new FakeHost(), log: () => {}, tasks: null });
    const teamActions = new Actions({ service: team, actor: null, passwordSet: true });
    assert.equal(teamActions.can().config, false);
    assert.equal((await teamActions.editConfig('web', { mode: 'observe' })).status, 403);
  });
});
