// A task is known by its number in its project. The id behind it is Masna's own and is never shown:
// every task here has an id that differs from its number.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { needsOf } from '../desktop/src/status.ts';
import { Actions } from '../src/api/actions.ts';
import { memoryView } from '../src/api/memory-view.ts';
import { pipelineView } from '../src/api/pipeline.ts';
import { queueView } from '../src/api/queue.ts';
import type { FactoryConfig } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { FactoryService } from '../src/service.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { FakeEnforceClient } from './fakes.ts';
import { FakeHost, project } from './helpers.ts';

const MAC = { cpus: 8, memoryGb: 16, docker: null };

async function setup() {
  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const store = new TaskStore(ledger);
  const make = (p: string, title: string) => store.create({ project: p, source: 'dashboard', title, body: '' });
  await make('api', 'One');
  await make('api', 'Two');
  const task = await make('web', 'Sign up'); // id 3, task #1 of web
  const cfg: FactoryConfig = {
    home: fs.mkdtempSync(path.join(os.tmpdir(), 'numbers-')),
    deployment: 'individual',
    projects: [project('web', { pipeline: true, mode: 'enforce', enforce: { ciChecks: ['test'] } })],
  };
  const service = new FactoryService(cfg, ledger, {
    hostFor: () => new FakeHost(),
    enforceClientFor: () => new FakeEnforceClient(),
    log: () => {},
    tasks: { store, pipeline: {} as never, trackerFor: () => null },
  });
  return { ledger, store, service, task };
}

describe('task numbers', () => {
  it('names a learned note by its task number, also one stored with the id', async () => {
    const { store, service, task } = await setup();
    assert.notEqual(task.id, task.num);
    const note = (id: string, source: string) => ({ id, at: new Date().toISOString(), taskId: task.id, status: 'applied', op: { op: 'add', id: `m${id}`, paths: null, text: 'x', source } });
    await store.setCursor('memory:web', JSON.stringify({ log: [note('c1', `review finding, task ${task.id}`), note('c2', `CI failure, task ${task.num}`), note('c3', 'comment, PR 3')] }));
    const v = (await memoryView(service, 'web'))!;
    assert.deepEqual(v.changes.map((c) => c.source).sort(), ['CI failure, task 1', 'comment, PR 3', 'review finding, task 1']);
  });

  it('shows the number for queued and running jobs', async () => {
    const { ledger, service, task } = await setup();
    await ledger.enqueue('web', task.id, 'task', 'task planning');
    await ledger.enqueue('web', task.id, 'gate', 'PR 3');
    const v = await queueView(service, { machine: MAC });
    assert.deepEqual(v.waiting.map((j) => [j.kind, j.ref]).sort(), [['gate', task.id], ['task', task.num]]);
  });

  it('lists new tasks on the Workflow page by number', async () => {
    const { ledger, store, service, task } = await setup();
    const v = (await pipelineView({ service, store } as never, 'web'))!;
    const recent = v.stages.flatMap((s) => s.recent).filter((r) => r.title === task.title);
    assert.ok(recent.length > 0);
    assert.deepEqual([...new Set(recent.map((r) => r.ref))], [task.num]);
    void ledger;
  });

  it('names the task number when a merge waits for agents', async () => {
    const { store, service, task } = await setup();
    await store.db.query("UPDATE tasks SET pr_number = 7, state = 'reviewing' WHERE id = $1", [task.id]);
    const r = await new Actions({ service, actor: 'me@example.com', passwordSet: false }).approveAndMerge('web', 7, 'a'.repeat(40));
    assert.match(r.error ?? '', /\(task #1\)/);
  });

  it('names the task number in the activity list when its job fails', async () => {
    const { ledger, service, task } = await setup();
    await ledger.enqueue('web', task.id, 'task', 'task planning');
    (service as any).runJob = async () => {
      throw new Error('boom');
    };
    await service.drain();
    await new Promise((r) => setTimeout(r, 50));
    service.stop();
    const a = service.activity.at(-1)!;
    assert.match(a.message, /^task 1: job task failed/);
    assert.equal(a.pr, 0, 'a task with no pull request links to none');
  });

  it('opens a desktop notification at the task number', () => {
    const item = { id: 'task:3', kind: 'task', signal: 'needs_person', title: 'Sign up', subtitle: 'stuck', task: 3, num: 1 };
    assert.equal(needsOf({ project: 'web', items: [item] })[0].path, '/p/web/tasks/1');
  });
});
