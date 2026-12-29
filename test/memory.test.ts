import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { actOn, applyOps, effectiveMemory, record, emptyState, MAX_NOTES, memorySnapshot, notes, publishMemory, restoreMemory, selectNotes, toOps, type MemoryOp, type MemoryState } from '../src/memory.ts';
import { learnPrompt, parseLessons } from '../src/agents/prompts.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { memoryRepo } from './fake-memory-repo.ts';

const add = (id: string, text: string, paths: string | null = null): MemoryOp => ({ op: 'add', id, paths, text, source: 'comment, PR 41' });
const state = (...pending: MemoryOp[]): MemoryState => ({ ...emptyState(), pending });
const texts = (t: string | undefined) => notes(t ?? '').map((n) => n.text);

describe('memory file', () => {
  it('adds under a heading per path and leaves hand-written lines alone', () => {
    const mine = '# Masna memory\n\n## Everywhere\n- My own line.\n\n## api/**\n- [m1] Seed first. (CI failure, task 2)\n';
    const out = applyOps(mine, [add('m2', 'Use pnpm.'), add('m3', 'Mock the clock.', 'api/**'), add('m4', 'Rebuild it.', 'web/**')]).text;
    assert.equal(out, '# Masna memory\n\n## Everywhere\n- My own line.\n- [m2] Use pnpm. (comment, PR 41)\n\n## api/**\n- [m1] Seed first. (CI failure, task 2)\n- [m3] Mock the clock. (comment, PR 41)\n\n## web/**\n- [m4] Rebuild it. (comment, PR 41)\n');
    const removed = applyOps(out, [{ op: 'remove', id: 'm4' }, { op: 'update', id: 'm1', text: 'Seed, then test.', source: 'comment, PR 50' }]).text;
    assert.doesNotMatch(removed, /web/);
    assert.match(removed, /- \[m1\] Seed, then test\. \(comment, PR 50\)/);
    assert.match(removed, /- My own line\./);
  });

  it('holds a limited number of notes', () => {
    const many = Array.from({ length: MAX_NOTES + 3 }, (_, i) => add(`m${i + 1}`, `Note ${i + 1}`));
    const full = applyOps('', many);
    assert.equal(notes(full.text).length, MAX_NOTES);
    assert.equal(full.applied.length, MAX_NOTES);
    assert.equal(notes(applyOps(full.text, [{ op: 'remove', id: 'm1' }, add('m99', 'Better')]).text).length, MAX_NOTES);
  });

  it('gives an agent the notes for the files at hand', () => {
    const file = '# Masna memory\nIntro.\n\n## Everywhere\n- A\n\n## api/\n- B\n\n## web/**\n- C\n';
    assert.equal(selectNotes(file, ['api/x.py']), '## Everywhere\n- A\n## api/\n- B');
    assert.equal(selectNotes(file, []), '## Everywhere\n- A\n## api/\n- B\n## web/**\n- C');
  });

  it('turns an answer into changes, without repeats or notes turned down before', () => {
    const file = '## Everywhere\n- [m3] Use pnpm. (comment, PR 1)\n';
    const out = toOps({ ...emptyState(), rejected: ['Never mind.'] }, file, {
      add: [{ paths: 'api/**', text: 'Seed\nfirst.', from: 1 }, { paths: null, text: 'use pnpm', from: 1 }, { paths: null, text: 'never mind', from: 1 }, { paths: null, text: 'No source.', from: 7 }],
      update: [{ id: 'm9', text: 'x', from: 1 }],
      remove: ['m3', 'm8'],
    }, (n) => (n === 1 ? 'comment, PR 2' : null));
    assert.deepEqual(out.ops, [{ op: 'remove', id: 'm3' }, { op: 'add', id: 'm4', paths: 'api/**', text: 'Seed first.', source: 'comment, PR 2' }]);
    assert.equal(out.next, 5);
  });

  it('reads the JSON at the end of the answer', () => {
    const answer = 'Nothing much.\n```json\n{"add":[{"paths":null,"text":"A","from":1}],"remove":["m1", 2]}\n```';
    assert.deepEqual(parseLessons(answer), { add: [{ paths: null, text: 'A', from: 1 }], update: [], remove: ['m1'] });
    assert.equal(parseLessons('no json'), null);
    assert.match(learnPrompt({ title: 'T' }, [{ kind: 'ci', text: 'tests failed' }], [], '', 40), /1\. CI failed, then was fixed: tests failed/);
  });
});

describe('memory pull request', () => {
  it('opens one, then adds to it, and starts the next one after a merge', async () => {
    const r = memoryRepo();
    let s = await publishMemory(r.client, state(add('m1', 'One')));
    assert.equal(r.prs.length, 1);
    assert.equal(r.main, undefined);
    assert.deepEqual(texts(r.proposed), ['One']);

    s = await publishMemory(r.client, { ...s, pending: [...s.pending, add('m2', 'Two')] });
    assert.equal(r.prs.length, 1);
    assert.deepEqual(texts(r.proposed), ['One', 'Two']);

    r.merge();
    s = await publishMemory(r.client, s);
    assert.deepEqual(s.pending, []);
    assert.equal(s.pr, null);
    assert.deepEqual(s.rejected, []);

    await publishMemory(r.client, { ...s, pending: [add('m3', 'Three')] });
    assert.equal(r.prs.length, 2);
    assert.deepEqual(texts(r.proposed), ['One', 'Two', 'Three']);
  });

  it('remembers notes from a closed PR as turned down', async () => {
    const r = memoryRepo();
    const s = await publishMemory(r.client, state(add('m1', 'One')));
    r.close();
    const after = await publishMemory(r.client, s);
    assert.deepEqual(after.rejected, ['One']);
    assert.deepEqual(after.pending, []);
    assert.equal(r.prs.length, 1);
  });

  it('leaves a PR you edited alone, and does not bring back what you deleted', async () => {
    const r = memoryRepo();
    let s = await publishMemory(r.client, state(add('m1', 'One'), add('m2', 'Two')));
    r.proposed = r.proposed!.replace('- [m2] Two (comment, PR 41)\n', '');
    const writes = r.writes.length;
    s = await publishMemory(r.client, { ...s, pending: [...s.pending, add('m3', 'Three')] });
    assert.equal(r.writes.length, writes);
    r.merge();
    s = await publishMemory(r.client, s);
    assert.deepEqual(s.rejected, ['Two']);
    assert.deepEqual(texts(r.proposed), ['One', 'Three']);
  });

  it('remembers a note you delete from the merged file', async () => {
    const r = memoryRepo('## Everywhere\n- [m1] One (x)\n- [m2] Two (x)\n');
    let s = await publishMemory(r.client, emptyState());
    r.main = '## Everywhere\n- [m2] Two (x)\n';
    s = await publishMemory(r.client, s);
    assert.deepEqual(s.rejected, ['One']);
  });

  it('does not take its own close for yours when GitHub fails right after it', async () => {
    const r = memoryRepo();
    let saved = await publishMemory(r.client, state(add('m1', 'One')));
    r.main = '## Everywhere\n- Mine.\n';
    const down = { ...r.client, putFile: async () => { throw new Error('GitHub is down'); } };
    const save = async (s: MemoryState) => void (saved = s);
    await assert.rejects(publishMemory(down, saved, save), /GitHub is down/);
    const after = await publishMemory(r.client, saved, save);
    assert.deepEqual(after.rejected, []);
    assert.deepEqual(texts(r.proposed), ['One']);
    assert.equal(r.prs.at(-1)!.state, 'open');
  });

  it('starts again from the default branch when the file changed there', async () => {
    const r = memoryRepo('## Everywhere\n- [m1] One (x)\n');
    let s = await publishMemory(r.client, state(add('m2', 'Two')));
    r.main = '## Everywhere\n- [m1] One (x)\n- Mine.\n';
    s = await publishMemory(r.client, s);
    assert.deepEqual(r.prs.map((p) => p.state), ['closed', 'open']);
    assert.match(r.proposed!, /- Mine\.\n- \[m2\] Two/);
    assert.equal(s.pr!.number, r.prs[1].number);
    assert.deepEqual(s.rejected, []);
  });
});

describe('the memory file during a task', () => {
  const repo = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sf-mem-'));

  it('is put back after an agent changes, makes or deletes it', () => {
    const d = repo();
    const file = path.join(d, '.masna', 'memory.md');
    let kept = memorySnapshot(d);
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, 'mine now');
    assert.equal(restoreMemory(d, kept), true);
    assert.equal(fs.existsSync(file), false);

    fs.writeFileSync(file, 'before');
    kept = memorySnapshot(d);
    fs.rmSync(path.dirname(file), { recursive: true });
    restoreMemory(d, kept);
    assert.equal(fs.readFileSync(file, 'utf8'), 'before');
  });

  it('never writes through a link the agent made', () => {
    const d = repo();
    const outside = repo();
    fs.mkdirSync(path.join(d, '.masna'));
    fs.writeFileSync(path.join(d, '.masna', 'memory.md'), 'before');
    const kept = memorySnapshot(d);
    fs.rmSync(path.join(d, '.masna'), { recursive: true });
    fs.symlinkSync(outside, path.join(d, '.masna'));
    restoreMemory(d, kept);
    assert.deepEqual(fs.readdirSync(outside), []);
    assert.equal(fs.readFileSync(path.join(d, '.masna', 'memory.md'), 'utf8'), 'before');
  });
});

describe('the learn job', () => {
  it('runs with the agent jobs, so a merge is never held up by it', async () => {
    const ledger = await Ledger.open(new SqliteDb(':memory:'));
    await ledger.enqueue('web', 3, 'learn', 'task merged');
    assert.equal(await ledger.claimNext('jobs'), null);
    assert.equal((await ledger.claimNext('agents'))!.kind, 'learn');
  });
});

describe('memory Masna keeps itself', () => {
  const add = { op: 'add' as const, id: 'm1', paths: null, text: 'Use pnpm.', source: 'comment, PR 1' };
  const by = (name?: string) => () => name;

  it('holds back a note out of another person\'s words until you add it', () => {
    let s = record(emptyState(), '', [add], { taskId: 1, at: '2026-01-01T00:00:00Z', by: by('mallory') });
    assert.equal(effectiveMemory(null, s), null);
    assert.equal(actOn(s, 'c1', 'undo'), null);
    s = actOn(s, 'c1', 'add')!;
    assert.match(effectiveMemory(null, s)!, /Use pnpm\./);
  });

  it('turns down a dismissed note for good', () => {
    const s = actOn(record(emptyState(), '', [add], { taskId: 1, at: '', by: by('mallory') }), 'c1', 'dismiss')!;
    assert.deepEqual([s.rejected, effectiveMemory('- x', s)], [['Use pnpm.'], '- x']);
  });

  it('undoes a removal by bringing the note back', () => {
    const repo = '## Everywhere\n- [m1] One (x)';
    const s = record(emptyState(), repo, [{ op: 'remove', id: 'm1' }], { taskId: 1, at: '', by: by() });
    assert.equal(s.log![0].was, 'One');
    assert.ok(!effectiveMemory(repo, s)!.includes('One'));
    assert.equal(effectiveMemory(repo, actOn(s, 'c1', 'undo')!), repo);
  });

  it('leaves your later edit of a line alone, and lists nothing that would not apply', () => {
    const repo = '## Everywhere\n- [m1] One (x)';
    const s = record(emptyState(), repo, [{ op: 'update', id: 'm1', text: 'Two', source: 'x' }, { op: 'remove', id: 'm9' }], { taskId: 1, at: '', by: by() });
    assert.equal(s.log!.length, 1);
    assert.equal(effectiveMemory('## Everywhere\n- [m1] Mine now (x)', s), '## Everywhere\n- [m1] Mine now (x)');
  });
});
