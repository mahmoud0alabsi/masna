import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Actions } from '../src/api/actions.ts';
import { loadConfig, saveConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { FactoryService } from '../src/service.ts';
import { FakeHost, project } from './helpers.ts';

/** A factory running on a masna.yml, and a way to change that file behind its back. */
async function running() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
  saveConfig({ home, deployment: 'individual', projects: [project('web', { mode: 'observe', linear: { team: 'ENG', label: 'masna', apiKeyEnv: 'LINEAR_API_KEY', states: {} as never } })] });
  const logs: string[] = [];
  const service = new FactoryService(loadConfig(home), await Ledger.open(new SqliteDb(':memory:')), { hostFor: () => new FakeHost(), log: (m) => logs.push(m), tasks: null });
  const actions = new Actions({ service, actor: 'me@x', passwordSet: false });
  const edit = (change: (cfg: ReturnType<typeof loadConfig>) => void) => {
    const c = loadConfig(home);
    change(c);
    saveConfig(c);
  };
  return { home, file: path.join(home, 'masna.yml'), service, actions, edit, logs };
}

describe('masna.yml changed while Masna runs', () => {
  it('takes the change in without a restart, on the objects already in use', async () => {
    const f = await running();
    const held = f.service.project('web')!;
    f.edit((c) => {
      c.projects[0].linear!.states.plan_review = 'Todo';
      c.projects.push(project('api'));
      c.workers = { agents: 3 };
    });
    f.service.reloadConfig();
    assert.equal(held.linear!.states.plan_review, 'Todo');
    assert.equal(f.service.project('web'), held);
    assert.ok(f.service.project('api'));
    assert.equal(f.service.workers.agents, 3);
  });

  it('keeps that change when the app saves something else', async () => {
    const f = await running();
    f.edit((c) => (c.projects[0].linear!.states.plan_review = 'Todo'));
    assert.equal((await f.actions.editConfig('web', { deleteBranch: true })).ok, true);
    const saved = loadConfig(f.home).projects[0];
    assert.equal(saved.linear!.states.plan_review, 'Todo');
    assert.equal(saved.deleteBranch, true);
  });

  it('keeps it when the app saves the queue settings, agent updates or a new project', async () => {
    const f = await running();
    f.edit((c) => (c.projects[0].mode = 'advisory'));
    assert.equal((await f.actions.setWorkers({ jobs: 2 })).ok, true);
    f.edit((c) => (c.projects[0].deleteBranch = true));
    assert.equal((await f.actions.setAgentUpdates(false)).ok, true);
    const saved = loadConfig(f.home);
    assert.equal(saved.projects[0].mode, 'advisory');
    assert.equal(saved.projects[0].deleteBranch, true);
    assert.equal(saved.workers?.jobs, 2);
  });

  it('keeps the old settings and overwrites nothing while the file cannot be read', async () => {
    const f = await running();
    const broken = 'projects: [oops\n';
    fs.writeFileSync(f.file, broken);
    f.service.reloadConfig();
    f.service.reloadConfig();
    assert.equal(f.service.project('web')!.mode, 'observe');
    assert.equal(f.logs.filter((l) => l.includes('masna.yml')).length, 1, 'said once, not on every check');
    const r = await f.actions.editConfig('web', { deleteBranch: true });
    assert.equal(r.ok, false);
    assert.match(r.error!, /masna\.yml/);
    assert.equal((await f.actions.setWorkers({ jobs: 2 })).ok, false);
    assert.equal(fs.readFileSync(f.file, 'utf8'), broken);
  });
});
