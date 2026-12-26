import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Actions } from '../src/api/actions.ts';
import { queueCounts, queueView } from '../src/api/queue.ts';
import { containerLimits } from '../src/agents/runner.ts';
import { loadConfig, saveConfig, type FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger, type Job } from '../src/ledger.ts';
import { suggestWorkers, workerWarnings, type MachineInfo } from '../src/machine.ts';
import { FactoryService } from '../src/service.ts';
import { FakeHost, project } from './helpers.ts';

const MAC: MachineInfo = { cpus: 10, memoryGb: 32, docker: { cpus: 8, memoryGb: 16 } };

async function setup(workers?: FactoryConfig['workers'], deployment: 'individual' | 'team' = 'individual') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const cfg: FactoryConfig = { home, deployment, projects: [project('web', { repo: 'acme/web' })], ...(workers ? { workers } : {}) };
  saveConfig(cfg);
  const service = new FactoryService(cfg, ledger, { hostFor: () => new FakeHost(), log: () => {}, tasks: null });
  // Jobs that run until released.
  const release: (() => void)[] = [];
  (service as any).runJob = (_j: Job) => new Promise<void>((r) => release.push(r));
  return { home, ledger, service, release };
}

const tick = () => new Promise((r) => setTimeout(r, 20));

describe('workers and the Queue page', () => {
  it('runs quick jobs and agent jobs in separate slots, and shows each slot', async () => {
    const { ledger, service, release } = await setup({ jobs: 2, agents: 1 });
    for (const pr of [1, 2, 3]) await ledger.enqueue('web', pr, 'gate', `PR ${pr}`);
    for (const t of [10, 11]) await ledger.enqueue('web', t, 'task', `task ${t}`);
    await service.drain();
    await tick();
    const v = await queueView(service, { machine: MAC });
    assert.deepEqual(v.slots.map((s) => [s.lane, s.job?.kind ?? null]), [['jobs', 'gate'], ['jobs', 'gate'], ['agents', 'task']]);
    assert.equal(v.counts.running, 3);
    assert.equal(v.counts.waiting, 2, 'one gate and one task wait');
    // The short counts every page shows: what runs in each lane, what waits, and the room there is.
    assert.deepEqual(await queueCounts(service), { jobs: 2, agents: 1, waiting: 2, failed: 0, capacity: { jobs: 2, agents: 1 } });

    // More slots take effect at once.
    service.setWorkers({ ...service.workers, jobs: 3 });
    await tick();
    assert.equal((await queueView(service, { machine: MAC })).counts.running, 4);
    release.forEach((r) => r());
    await tick();
    service.stop();
  });

  it('groups jobs that gave up by cause, and suggests counts for the machine', async () => {
    const { ledger, service } = await setup();
    for (const pr of [1, 2]) {
      const id = await ledger.enqueue('web', pr, 'outcome', 'merged');
      await ledger.db.query("UPDATE jobs SET status = 'failed', attempts = 5, last_error = 'TOKEN is not set' WHERE id = $1", [id]);
    }
    const v = await queueView(service, { machine: MAC });
    assert.equal(v.defaults, true);
    assert.deepEqual(v.settings, { jobs: 4, agents: 1, containerCpus: 2, containerMemoryGb: 4 });
    assert.deepEqual(v.failed.map((g) => [g.cause, g.jobs.length]), [['TOKEN is not set', 2]]);
    assert.deepEqual(v.suggested, { jobs: 8, agents: 3 }, '16 GB × 0.75 / 4 GB = 3 agents; 8 Docker CPUs / 2 = 4');
    assert.deepEqual(v.warnings, []);
    service.stop();
  });

  it('warns about rate limits and containers that do not fit', () => {
    const w = workerWarnings(MAC, { jobs: 12, agents: 5, containerCpus: 4, containerMemoryGb: 4 });
    assert.ok(w.some((x) => /secondary rate limits/.test(x)));
    assert.ok(w.some((x) => /5 agents × 4 GB/.test(x)));
    assert.ok(w.some((x) => /builds will be slow/.test(x)));
    assert.ok(workerWarnings({ ...MAC, docker: null }, { jobs: 2, agents: 1, containerCpus: 2, containerMemoryGb: 4 }).some((x) => /Docker is not running/.test(x)));
    assert.deepEqual(suggestWorkers({ cpus: 4, memoryGb: 8, docker: { cpus: 2, memoryGb: 4 } }, { containerCpus: 2, containerMemoryGb: 4 }), { jobs: 4, agents: 1 });
  });

  it('saves worker settings from the dashboard, applies them live, and refuses bad ones', async () => {
    const { home, service } = await setup();
    const a = new Actions({ service, actor: 'mahmoud', passwordSet: false });
    const r = await a.setWorkers({ jobs: 6, agents: 2, containerCpus: 1.5, containerMemoryGb: 3 });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(loadConfig(home).workers, { jobs: 6, agents: 2, containerCpus: 1.5, containerMemoryGb: 3 });
    assert.equal(service.workers.agents, 2);
    assert.deepEqual(containerLimits, { cpus: 1.5, memoryGb: 3 });
    assert.equal((await a.setWorkers({ jobs: 0 })).status, 400);
    assert.equal((await a.setWorkers({ agents: 1.5 })).status, 400);
    assert.equal((await a.setWorkers({ threads: 2 })).status, 400);
    service.stop();
    const team = await setup(undefined, 'team');
    assert.equal((await new Actions({ service: team.service, actor: 'x', passwordSet: true }).setWorkers({ jobs: 2 })).status, 403);
    team.service.stop();
    containerLimits.cpus = 2;
    containerLimits.memoryGb = 4;
  });

  it('refuses a masna.yml with workers out of range', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
    fs.writeFileSync(path.join(home, 'masna.yml'), 'workers:\n  jobs: 0\n');
    assert.throws(() => loadConfig(home), /workers.jobs must be a whole number from 1 to 32/);
  });
});
