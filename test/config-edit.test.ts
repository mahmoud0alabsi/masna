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

  it('saves to factory.yml and changes the running project, on an individual factory only', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    const cfg: FactoryConfig = { home, deployment: 'individual', projects: [project('web', { mode: 'observe' })] };
    const service = new FactoryService(cfg, ledger, { hostFor: () => new FakeHost(), log: () => {}, tasks: null });
    const actions = new Actions({ service, actor: 'me@x', passwordSet: false });
    assert.equal(actions.can().config, true);
    const r = await actions.editConfig('web', { mode: 'advisory', pipeline: true });
    assert.equal(r.ok, true, r.error);
    assert.match(r.note!, /Restart the factory to start the task pipeline/);
    assert.equal(service.project('web')!.mode, 'advisory');
    assert.equal(loadConfig(home).projects[0].mode, 'advisory');
    assert.ok((await ledger.events({ project: 'web', limit: 5 })).some((e) => e.type === 'config.changed'));
    assert.equal((await actions.editConfig('web', { mode: 'nope' })).status, 400);
    assert.equal(loadConfig(home).projects[0].mode, 'advisory', 'a refused change saves nothing');

    const team = new FactoryService({ ...cfg, deployment: 'team' }, ledger, { hostFor: () => new FakeHost(), log: () => {}, tasks: null });
    const teamActions = new Actions({ service: team, actor: null, passwordSet: true });
    assert.equal(teamActions.can().config, false);
    assert.equal((await teamActions.editConfig('web', { mode: 'observe' })).status, 403);
  });
});
