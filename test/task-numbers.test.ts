import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { branchName } from '../src/tasks/pipeline.ts';

const make = (store: TaskStore, project: string, title = 'T') => store.create({ project, source: 'dashboard', title, body: '' });

describe('task numbers', () => {
  it('counts from 1 in each project, and finds a task by its number', async () => {
    const store = new TaskStore(await Ledger.open(new SqliteDb(':memory:')));
    const made = [await make(store, 'a'), await make(store, 'b'), await make(store, 'a')];
    assert.deepEqual(made.map((t) => [t.id, t.num]), [[1, 1], [2, 1], [3, 2]]);
    assert.equal((await store.byNumber('a', 2))!.id, 3);
    assert.equal(await store.byNumber('b', 2), null);
  });

  it('numbers the tasks of an older database once, keeping a copy of it first', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'masna-num-'));
    const file = path.join(dir, 'ledger.db');
    const old = await Ledger.open(new SqliteDb(file));
    const before = new TaskStore(old);
    for (const p of ['a', 'b', 'a', 'a']) await make(before, p);
    // As an older Masna left it: no numbers.
    await old.db.query('DROP INDEX tasks_number');
    await old.db.query('ALTER TABLE tasks DROP COLUMN num');
    await old.close();

    const upgraded = await Ledger.open(new SqliteDb(file));
    const store = new TaskStore(upgraded);
    assert.deepEqual((await store.list()).map((t) => [t.id, t.num]), [[4, 3], [3, 2], [2, 1], [1, 1]]);
    assert.equal((await upgraded.verify()).ok, true);
    const copy = `${file}.before-task-numbers`;
    assert.ok(fs.existsSync(copy));
    const kept = new SqliteDb(copy);
    const columns = await kept.query('SELECT name FROM pragma_table_info(\'tasks\')');
    await kept.close(); // Windows cannot delete an open file
    assert.ok(!columns.some((c) => c.name === 'num'));
    await upgraded.close();

    fs.rmSync(copy);
    await (await Ledger.open(new SqliteDb(file))).close();
    assert.ok(!fs.existsSync(copy), 'opened again, there is nothing to change');
  });

  it('names a new branch by the number, not the database id', async () => {
    const store = new TaskStore(await Ledger.open(new SqliteDb(':memory:')));
    await make(store, 'a');
    assert.equal(branchName(await make(store, 'b', 'Add a page')), 'masna/1-add-a-page');
  });
});
