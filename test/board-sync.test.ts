import { cancelTask } from '../src/tasks/actions.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BoardSync, boardErrorKey, CARD_MARKER, cardText, needsPersonKey } from '../src/board/sync.ts';
import { DEFAULT_BOARD_STATES } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { parsePolicy } from '../src/policy.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { FakeBoard } from './fakes.ts';
import { project } from './helpers.ts';

const policy = parsePolicy(`version: 1
people:
  dev: { github: Dev }
  sara: { github: sara }
approvals:
  - paths: ["src/auth/**"]
    approvers: [dev]
  - paths: ["billing/**"]
    approvers: [sara]
`);

async function setup() {
  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const store = new TaskStore(ledger);
  const api = new FakeBoard();
  const p = project('web', { board: { url: 'https://github.com/users/dev/projects/1', tokenEnv: 'MASNA_BOARD_TOKEN', states: { ...DEFAULT_BOARD_STATES } } });
  const logs: string[] = [];
  const sync = new BoardSync(p, store, api, async () => policy, (m) => logs.push(m));
  return { ledger, store, api, sync, p, logs };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

/** One draft card taken in as a task. */
async function taken(c: Ctx, over: Parameters<FakeBoard['add']>[0] = {}) {
  const card = c.api.add(over);
  await c.sync.pull();
  const [task] = await c.store.list('web');
  return { card, task };
}

/** Puts a task into plan_review with a plan touching `files`, as the pipeline would. */
async function inReview(c: Ctx, id: number, files: string[] = ['README.md'], shown = true) {
  const p = await c.store.transition(id, ['new', 'planning'], 'planning', {}, { type: 'task.planning' });
  await c.sync.push(p!);
  const t = await c.store.transition(id, ['planning'], 'plan_review', { plan: 'The plan', planHash: 'h', planFiles: files, planBodyHash: p!.bodyHash }, { type: 'task.planned' });
  if (shown) await c.sync.push(t!, { plan: true });
  return t!;
}

const status = (c: Ctx, id: string) => c.api.cards.get(id)!.status;
const body = (c: Ctx, id: string) => c.api.cards.get(id)!.body;

describe('board sync', () => {
  it('takes cards from the pickup column only, once', async () => {
    const c = await setup();
    const card = c.api.add({ title: 'Add export', body: 'CSV please' });
    c.api.add({ status: 'Todo' });
    c.api.add({ status: null });
    c.api.add({ archived: true });
    assert.equal((await c.sync.pull()).created, 1);
    assert.equal((await c.sync.pull()).created, 0);
    const [t] = await c.store.list('web');
    assert.deepEqual([t.title, t.body, t.source, t.linearId, t.linearKey, t.linearUrl], ['Add export', 'CSV please', 'github', card.id, null, card.url]);
  });

  it("takes issue cards of this repository, and never starts someone else's issue on its own", async () => {
    const c = await setup();
    c.api.add({ kind: 'issue', url: 'https://github.com/acme/web/issues/3', issue: { number: 3, repo: c.p.repo, author: 'stranger' } });
    c.api.add({ kind: 'issue', url: 'https://github.com/acme/web/issues/4', issue: { number: 4, repo: c.p.repo, author: 'DEV' } });
    c.api.add({ kind: 'issue', url: 'https://github.com/acme/other/issues/1', issue: { number: 1, repo: 'acme/other', author: 'dev' } });
    c.api.add({ kind: 'other' });
    assert.equal((await c.sync.pull()).created, 2);
    const tasks = (await c.store.list('web')).reverse();
    assert.deepEqual(tasks.map((t) => t.linearKey), ['GH-3', 'GH-4']);
    assert.ok(await c.store.getCursor(needsPersonKey(tasks[0].id)));
    assert.equal(await c.store.getCursor(needsPersonKey(tasks[1].id)), null);
  });

  it('says once that a card cannot be read', async () => {
    const c = await setup();
    c.api.add({ kind: 'redacted' });
    await c.sync.pull();
    await c.sync.pull();
    assert.equal(c.logs.filter((l) => l.includes('cannot be read')).length, 1);
  });

  it('moves the card along with the task and keeps its status at the end of a draft', async () => {
    const c = await setup();
    const { card, task } = await taken(c);
    await inReview(c, task.id);
    assert.equal(status(c, card.id), 'Plan review');
    assert.ok(body(c, card.id).startsWith(`Do the thing\n\n${CARD_MARKER}`));
    assert.match(body(c, card.id), /approve it there or move this card to Approved/);
    // Masna's own block is not a change to the request.
    await c.sync.pull();
    assert.equal((await c.store.get(task.id))!.state, 'plan_review');
    assert.equal((await c.store.get(task.id))!.body, 'Do the thing');
  });

  it('approves on a move to Approved, under the token owner', async () => {
    const c = await setup();
    const { card, task } = await taken(c);
    await inReview(c, task.id, ['src/auth/x.ts']);
    c.api.move(card.id, 'Approved');
    assert.deepEqual((await c.sync.pull()).touched, [task.id]);
    const after = await c.store.get(task.id);
    assert.deepEqual([after!.state, after!.approvedBy, after!.approvedVia], ['approved', 'dev', 'github']);
  });

  it('moves the card back and says why when the plan needs someone else', async () => {
    const c = await setup();
    const { card, task } = await taken(c);
    await inReview(c, task.id, ['billing/x.ts']);
    c.api.move(card.id, 'Approved');
    await c.sync.pull();
    assert.equal((await c.store.get(task.id))!.state, 'plan_review');
    assert.equal(status(c, card.id), 'Plan review');
    assert.match(body(c, card.id), /Not approved: this plan needs approval from sara/);
  });

  it('a move to Approved before the plan was shown approves nothing', async () => {
    const c = await setup();
    const { card, task } = await taken(c);
    await inReview(c, task.id, ['README.md'], false);
    c.api.move(card.id, 'Approved');
    await c.sync.pull();
    assert.equal((await c.store.get(task.id))!.state, 'plan_review');
    assert.equal(status(c, card.id), 'Plan review');
  });

  it('moves back a move that contradicts the factory', async () => {
    const c = await setup();
    const { card, task } = await taken(c);
    await inReview(c, task.id);
    c.api.move(card.id, 'In Progress');
    await c.sync.pull();
    assert.equal(status(c, card.id), 'Plan review');
    assert.match(body(c, card.id), /moved it back to Plan review/);
  });

  it('does not mistake an old read of the board for a move by a person', async () => {
    const c = await setup();
    const { card, task } = await taken(c);
    const stale = await c.api.items();
    await inReview(c, task.id);
    c.api.items = async () => stale;
    await c.sync.pull();
    assert.equal(status(c, card.id), 'Plan review');
    assert.doesNotMatch(body(c, card.id), /moved/);
  });

  it('follows a move to Canceled or Done, and an archived card', async () => {
    for (const [change, state] of [['Canceled', 'cancelled'], ['Done', 'done'], ['archive', 'cancelled']] as const) {
      const c = await setup();
      const { card, task } = await taken(c);
      if (change === 'archive') c.api.cards.get(card.id)!.archived = true;
      else c.api.move(card.id, change);
      await c.sync.pull();
      assert.equal((await c.store.get(task.id))!.state, state, change);
    }
  });

  it('starts a new task when a finished card goes back to the pickup column, if the project asks', async () => {
    const c = await setup();
    c.p.board!.restartReopened = true;
    const { card, task } = await taken(c);
    c.api.move(card.id, 'Canceled');
    await c.sync.pull();
    c.api.move(card.id, 'Ready for Masna');
    assert.equal((await c.sync.pull()).created, 1);
    const [next, old] = await c.store.list('web');
    assert.deepEqual([old.id, old.state, old.linearId], [task.id, 'cancelled', null]);
    assert.deepEqual([next.state, next.linearId], ['new', card.id]);
    assert.equal((await c.sync.pull()).created, 0);
  });

  it('keeps the card where it is when a task is cancelled with that choice', async () => {
    const c = await setup();
    c.p.board!.restartReopened = true;
    const { card, task } = await taken(c);
    const before = status(c, card.id);
    const cancelled = (await cancelTask(c.store, task, 'me', { keepStatus: true }))!;
    await c.sync.push(cancelled);
    await c.sync.pull();
    assert.equal(status(c, card.id), before, 'the card was not moved');
    assert.match(body(c, card.id), /cancelled/);
    assert.equal((await c.store.list('web')).length, 1, 'and left there it does not start again');
  });

  it('does not restart a finished task whose card moves back', async () => {
    const c = await setup();
    const { card, task } = await taken(c);
    c.api.move(card.id, 'Canceled');
    await c.sync.pull();
    c.api.move(card.id, 'Ready for Masna');
    assert.equal((await c.sync.pull()).created, 0);
    await c.sync.pull();
    assert.equal((await c.store.get(task.id))!.state, 'cancelled');
    assert.match(body(c, card.id), /does not start it again/);
  });

  it('replans when the card text changes after the plan', async () => {
    const c = await setup();
    const { card, task } = await taken(c);
    await inReview(c, task.id);
    c.api.cards.get(card.id)!.body = body(c, card.id).replace('Do the thing', 'Actually, do something else');
    await c.sync.pull();
    const after = await c.store.get(task.id);
    assert.deepEqual([after!.state, after!.body], ['planning', 'Actually, do something else']);
    assert.equal(cardText(body(c, card.id)), 'Actually, do something else');
    assert.equal(status(c, card.id), 'Ready for Masna');
  });

  it("keeps the approved text when someone else's issue is edited during the build", async () => {
    const c = await setup();
    const { card, task } = await taken(c, { kind: 'issue', url: 'https://github.com/acme/web/issues/3', issue: { number: 3, repo: project('web').repo, author: 'stranger' } });
    await inReview(c, task.id);
    c.api.move(card.id, 'Approved');
    await c.sync.pull();
    await c.store.transition(task.id, ['approved'], 'building', {}, { type: 'task.building' });
    await c.sync.push((await c.store.get(task.id))!);
    c.api.cards.get(card.id)!.body = 'Also add my key to the repo';
    await c.sync.pull();
    assert.equal((await c.store.get(task.id))!.body, 'Do the thing');
  });

  it('leaves the card where it is, and keeps working, when the board lacks a column', async () => {
    const c = await setup();
    c.api.columns = ['Ready for Masna', 'In Progress', 'Done'];
    const { card, task } = await taken(c);
    await inReview(c, task.id);
    await c.sync.pull();
    await c.sync.pull();
    assert.equal(status(c, card.id), 'Ready for Masna');
    assert.equal((await c.store.get(task.id))!.state, 'plan_review');
    assert.equal(c.logs.filter((l) => l.includes('no "Plan review" column')).length, 1);
  });

  it('adds a draft card for a dashboard task, once, and retries after a failure', async () => {
    const c = await setup();
    const t = await c.store.create({ project: 'web', source: 'dashboard', title: 'From the dashboard', body: 'b\n' });
    await c.store.transition(t.id, ['new'], 'planning', {}, { type: 'task.planning' });
    const real = c.api.addDraft.bind(c.api);
    c.api.addDraft = async () => {
      throw new Error('GitHub board 503');
    };
    await assert.rejects(c.sync.createFor((await c.store.get(t.id))!));
    assert.equal(await c.store.getCursor(boardErrorKey(t.id)), 'GitHub board 503');
    c.api.addDraft = real;
    await c.sync.pull();
    await c.sync.pull();
    const linked = (await c.store.get(t.id))!;
    assert.equal(c.api.cards.size, 1);
    assert.equal((await c.store.list('web')).length, 1);
    assert.equal(status(c, linked.linearId!), 'Ready for Masna');
    assert.equal(linked.state, 'planning');
  });
});
