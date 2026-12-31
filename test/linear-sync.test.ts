import { cancelTask } from '../src/tasks/actions.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_LINEAR_STATES } from '../src/config.ts';
import { SqliteDb } from '../src/db.ts';
import { Ledger } from '../src/ledger.ts';
import { needsPersonKey } from '../src/board/sync.ts';
import { LinearSync, linkErrorKey, skippedKey, TASK_MARKER } from '../src/linear/sync.ts';
import { parsePolicy } from '../src/policy.ts';
import { TaskStore } from '../src/tasks/store.ts';
import { FakeLinear } from './fakes.ts';
import { project } from './helpers.ts';

const policy = parsePolicy(`version: 1
people:
  sara: { linear: sara@example.com }
approvals:
  - paths: ["src/auth/**"]
    approvers: [sara]
`);

async function setup(loadPolicy: () => Promise<typeof policy> = async () => policy, linearProject?: string) {
  const ledger = await Ledger.open(new SqliteDb(':memory:'));
  const store = new TaskStore(ledger);
  const api = new FakeLinear();
  const p = project('web', { linear: { apiKeyEnv: 'LINEAR_API_KEY', team: 'ENG', label: 'factory', states: { ...DEFAULT_LINEAR_STATES }, ...(linearProject ? { project: linearProject } : {}) } });
  const logs: string[] = [];
  const sync = new LinearSync(p, store, api, loadPolicy, (m) => logs.push(m));
  return { ledger, store, api, sync, p, logs };
}

/** Puts a task into plan_review with a plan touching `files`, as the pipeline would. */
async function inReview(store: TaskStore, sync: LinearSync, id: number, files: string[]) {
  const p = await store.transition(id, ['new'], 'planning', {}, { type: 'task.planning' });
  const t = await store.transition(id, ['planning'], 'plan_review', { plan: 'The plan', planHash: 'h', planFiles: files, planBodyHash: p!.bodyHash }, {
    type: 'task.planned',
  });
  await sync.push(t!, { plan: true });
  return t!;
}

describe('Linear comments', () => {
  it('says in plain words that Masna wrote them', async () => {
    const { store, api, sync } = await setup();
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    await inReview(store, sync, t.id, []);
    assert.match(api.factoryComments(issue.id)[0].body, /^<!-- masna:task -->\n🤖 \*\*Masna\*\*/);
  });
});

describe('Linear sub-issues', () => {
  async function parent(on: boolean) {
    const c = await setup();
    if (on) c.p.linear!.subIssues = true;
    const issue = c.api.addIssue({ description: 'Parent text' });
    const mine = c.api.addSubIssue(issue.id, { title: 'Add the column', description: 'A CSV column' });
    const theirs = c.api.addSubIssue(issue.id, { title: 'Their part', description: 'secret plan', assigneeId: 'u-other' });
    const own = c.api.addSubIssue(issue.id, { title: 'Own task', description: 'separate', labels: ['factory'], state: 'Plan review' });
    const done = c.api.addSubIssue(issue.id, { title: 'Old part', description: 'finished', state: 'Done' });
    await c.sync.pull();
    const t = (await c.store.list('web')).find((x) => x.linearId === issue.id)!;
    return { ...c, issue, mine, theirs, own, done, t };
  }
  const state = (c: { api: FakeLinear }, id: string) => c.api.issues.get(id)!.state;
  async function to(c: Awaited<ReturnType<typeof parent>>, next: 'building' | 'done' | 'cancelled') {
    const now = (await c.store.get(c.t.id))!;
    await c.sync.push((await c.store.transition(c.t.id, [now.state], next, {}, { type: 'task.test' }))!);
  }

  it('is off by default', async () => {
    const c = await parent(false);
    assert.equal(c.t.body, 'Parent text');
    await to(c, 'building');
    assert.equal(state(c, c.mine.id), 'Todo');
  });

  it('gives the planner your sub-issues and moves them with the parent', async () => {
    const c = await parent(true);
    assert.match(c.t.body, /Parent text[\s\S]*Add the column[\s\S]*A CSV column/);
    assert.doesNotMatch(c.t.body, /secret plan|separate|finished/);
    await to(c, 'building');
    assert.equal(state(c, c.mine.id), 'In Progress');
    assert.equal(state(c, c.theirs.id), 'Todo');
    assert.equal(state(c, c.done.id), 'Done');
    await to(c, 'done');
    assert.equal(state(c, c.mine.id), 'Done');
  });

  it('puts them back when the task is cancelled', async () => {
    const c = await parent(true);
    await to(c, 'building');
    await to(c, 'cancelled');
    assert.equal(state(c, c.mine.id), 'Todo');
  });

  it('waits for a person when somebody else wrote a sub-issue', async () => {
    const c = await setup();
    c.p.linear!.subIssues = true;
    const issue = c.api.addIssue();
    c.api.addSubIssue(issue.id, { creatorId: 'u-other' });
    await c.sync.pull();
    const [t] = await c.store.list('web');
    assert.ok(await c.store.getCursor(needsPersonKey(t.id)));
  });
});

describe('Linear sync', () => {
  it('creates one task per labelled issue', async () => {
    const { store, api, sync } = await setup();
    const issue = api.addIssue({ title: 'Add export', description: 'CSV please' });
    api.addIssue({ labels: ['other'] });
    assert.equal((await sync.pull()).created, 1);
    assert.equal((await sync.pull()).created, 0);
    const [t] = await store.list('web');
    assert.deepEqual([t.title, t.body, t.source, t.linearKey, t.linearUrl], ['Add export', 'CSV please', 'linear', issue.identifier, issue.url]);
  });

  it('skips issues already closed when first seen', async () => {
    const { store, api, sync } = await setup();
    api.addIssue({ state: 'Done' });
    api.addIssue({ state: 'Canceled' });
    await sync.pull();
    assert.equal((await store.list('web')).length, 0);
  });

  it('approves on /approve from an approver', async () => {
    const { store, api, sync } = await setup();
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    await inReview(store, sync, t.id, ['src/auth/login.ts']);
    assert.equal(api.issues.get(issue.id)!.state, 'Plan review');
    api.personComment(issue.id, '/approve', 'sara@example.com');
    const r = await sync.pull();
    assert.ok(r.touched.includes(t.id));
    const after = await store.get(t.id);
    assert.deepEqual([after!.state, after!.approvedBy, after!.approvedVia], ['approved', 'sara', 'linear']);
  });

  it('refuses /approve from someone else and says who can', async () => {
    const { store, api, sync } = await setup();
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    await inReview(store, sync, t.id, ['src/auth/login.ts']);
    api.personComment(issue.id, '/approve', 'omar@example.com');
    await sync.pull();
    assert.equal((await store.get(t.id))!.state, 'plan_review');
    assert.ok(api.factoryComments(issue.id).some((c) => /sara/.test(c.body) && c.body.includes(TASK_MARKER)));
  });

  it("never treats the factory's own comments as commands", async () => {
    const { store, api, sync } = await setup();
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    await inReview(store, sync, t.id, ['README.md']);
    api.personComment(issue.id, `${TASK_MARKER}\nReply /approve to start`, 'someone@example.com');
    await sync.pull();
    assert.equal((await store.get(t.id))!.state, 'plan_review');
  });

  it('sends the plan back on /revise with notes', async () => {
    const { store, api, sync } = await setup();
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    await inReview(store, sync, t.id, ['README.md']);
    api.personComment(issue.id, '/revise keep the old API too', 'dev@example.com');
    await sync.pull();
    const after = await store.get(t.id);
    assert.deepEqual([after!.state, after!.reviseNotes], ['planning', 'keep the old API too']);
  });

  it('replans when the description changes after the plan', async () => {
    const { ledger, store, api, sync } = await setup();
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    await inReview(store, sync, t.id, ['README.md']);
    api.edit(issue.id, { description: 'Actually, do something else' });
    await sync.pull();
    const after = await store.get(t.id);
    assert.deepEqual([after!.state, after!.body], ['planning', 'Actually, do something else']);
    assert.ok((await ledger.events({ project: 'web' })).some((e) => e.type === 'task.plan_stale'));
  });

  it('follows a move to Canceled', async () => {
    const { store, api, sync } = await setup();
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    api.move(issue.id, 'Canceled', 'dev@example.com');
    await sync.pull();
    assert.equal((await store.get(t.id))!.state, 'cancelled');
  });

  it('approves on a move to Approved by an approver, and undoes it for anyone else', async () => {
    const { store, api, sync } = await setup();
    const a = api.addIssue();
    const b = api.addIssue();
    await sync.pull();
    const [tb, ta] = await store.list('web');
    await inReview(store, sync, ta.id, ['src/auth/x.ts']);
    await inReview(store, sync, tb.id, ['src/auth/x.ts']);
    api.move(a.id, 'Approved', 'sara@example.com');
    api.move(b.id, 'Approved', 'omar@example.com');
    await sync.pull();
    assert.equal((await store.get(ta.id))!.state, 'approved');
    assert.equal((await store.get(tb.id))!.state, 'plan_review');
    assert.equal(api.issues.get(b.id)!.state, 'Plan review');
    assert.ok(api.factoryComments(b.id).some((c) => /sara/.test(c.body)));
  });

  it('a move to Approved that Linear does not attribute to anyone asks for /approve instead', async () => {
    const { store, api, sync } = await setup();
    const a = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    await inReview(store, sync, t.id, ['src/x.ts']);
    api.move(a.id, 'Approved', 'someone@example.com');
    api.history.delete(a.id); // Linear returned no history for the move
    await sync.pull();
    assert.equal((await store.get(t.id))!.state, 'plan_review');
    assert.equal(api.issues.get(a.id)!.state, 'Plan review');
    assert.ok(api.factoryComments(a.id).some((c) => /did not say who moved it/.test(c.body) && /\/approve/.test(c.body)));
  });

  it('moves back any other status change that contradicts the factory, with a reason', async () => {
    const { store, api, sync } = await setup();
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    await inReview(store, sync, t.id, ['README.md']);
    api.move(issue.id, 'In Progress', 'dev@example.com');
    await sync.pull();
    assert.equal(api.issues.get(issue.id)!.state, 'Plan review');
    assert.equal((await store.get(t.id))!.state, 'plan_review');
    assert.ok(api.factoryComments(issue.id).some((c) => /moved it back/i.test(c.body)));
  });

  it('reads from and files into the Linear project the factory project names', async () => {
    const { store, api, sync } = await setup(undefined, 'Nest Egg');
    api.addIssue({ title: 'In the project', description: 'd', labels: ['factory'], project: 'Nest Egg' });
    api.addIssue({ title: 'Elsewhere in the team', description: 'd', labels: ['factory'], project: 'Other' });
    assert.equal((await sync.pull()).created, 1);
    const t = await store.create({ project: 'web', source: 'dashboard', title: 'From the dashboard', body: 'b' });
    await sync.createFor(t);
    assert.equal(api.issues.get((await store.get(t.id))!.linearId!)!.project, 'Nest Egg');
  });

  it('creates the Linear issue for a dashboard task and attaches the PR once', async () => {
    const { store, api, sync } = await setup();
    const t = await store.create({ project: 'web', source: 'dashboard', title: 'From the dashboard', body: 'b' });
    await sync.createFor(t);
    const linked = await store.get(t.id);
    assert.ok(linked!.linearId);
    assert.equal(api.issues.get(linked!.linearId!)!.title, 'From the dashboard');
    assert.equal((await sync.pull()).created, 0);
    const withPr = await store.update(t.id, { prUrl: 'https://github.com/acme/web/pull/7', prNumber: 7 });
    await sync.push(withPr!);
    await sync.push(withPr!);
    assert.equal(api.attachments.length, 1);
  });
});

describe('Linear sync: nothing is dropped', () => {
  it('links a dashboard task on a later poll when creating its issue failed', async () => {
    const { store, api, sync, logs } = await setup();
    const t = await store.create({ project: 'web', source: 'dashboard', title: 'From the dashboard', body: 'b' });
    await store.transition(t.id, ['new'], 'planning', {}, { type: 'task.planning' });
    const real = api.createIssue.bind(api);
    api.createIssue = async () => {
      throw new Error('Linear 503');
    };
    await assert.rejects(sync.createFor(t));
    assert.equal(await store.getCursor(linkErrorKey(t.id)), 'Linear 503');
    await sync.pull();
    await sync.pull();
    // The pipeline already logged this failure; polls repeating it say nothing new.
    assert.equal(logs.filter((l) => l.includes('could not create')).length, 0);
    api.createIssue = real;
    await sync.pull();
    const linked = await store.get(t.id);
    assert.ok(linked!.linearId);
    assert.equal(await store.getCursor(linkErrorKey(t.id)), '');
  });

  it('leaves a brand-new dashboard task to the pipeline, so it never gets two issues', async () => {
    const { store, api, sync } = await setup();
    await store.create({ project: 'web', source: 'dashboard', title: 'Just made', body: 'b' });
    await sync.pull();
    assert.equal(api.issues.size, 0);
  });

  it('takes issues that came in while the workflow built nothing once it builds again', async () => {
    const { store, api, sync, p } = await setup();
    p.workflow = { preset: 'review-only' } as typeof p.workflow;
    api.addIssue({ title: 'Waiting' });
    await sync.pull();
    assert.equal((await store.list('web')).length, 0);
    api.addIssue({ title: 'Later' });
    await sync.pull();
    p.workflow = undefined;
    assert.equal((await sync.pull()).created, 2);
  });

  it('reads issues again from the start when the label changes', async () => {
    const { api, sync, p } = await setup();
    api.addIssue({ labels: ['build'] });
    await sync.pull();
    p.linear!.label = 'build';
    assert.equal((await sync.pull()).created, 1);
  });

  it('says once that a finished task is not restarted when its issue is reopened', async () => {
    const { store, api, sync } = await setup();
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    const done = await store.transition(t.id, ['new'], 'done', {}, { type: 'task.done' });
    await sync.push(done!);
    assert.equal(api.issues.get(issue.id)!.state, 'Done');
    api.move(issue.id, 'Todo', 'sara@example.com');
    await sync.pull();
    api.edit(issue.id, { title: 'touched' });
    await sync.pull();
    const notes = api.factoryComments(issue.id).filter((c) => /does not start it again/.test(c.body));
    assert.equal(notes.length, 1);
    assert.equal((await store.get(t.id))!.state, 'done');
  });

  it('starts a new task when a finished issue is reopened, if the project says so', async () => {
    const { store, api, sync, p } = await setup();
    p.linear!.restartReopened = true;
    const issue = api.addIssue({ title: 'Add export' });
    await sync.pull();
    const [first] = await store.list('web');
    await sync.push((await cancelTask(store, first, 'sara'))!);
    await sync.pull();
    assert.equal((await store.list('web')).length, 1, 'closed: nothing to do');
    api.move(issue.id, 'Todo', 'sara@example.com');
    await sync.pull();
    await sync.pull();
    const tasks = await store.list('web');
    assert.equal(tasks.length, 2);
    assert.deepEqual([tasks[0].state, tasks[0].linearId, tasks[1].state, tasks[1].linearId], ['new', issue.id, 'cancelled', null]);
  });

  it('can cancel a task and leave its issue where it is', async () => {
    const { store, api, sync, p } = await setup();
    p.linear!.restartReopened = true;
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    await inReview(store, sync, t.id, []);
    await sync.push((await cancelTask(store, (await store.get(t.id))!, 'sara', { keepStatus: true }))!);
    api.edit(issue.id, { title: 'touched' });
    await sync.pull();
    assert.equal(api.issues.get(issue.id)!.state, 'Plan review');
    assert.equal((await store.list('web')).length, 1, 'it was never closed, so nothing is reopened');
  });

  it('stops a task when its label is removed, but not when the label setting is renamed', async () => {
    const { store, api, sync, p } = await setup();
    const a = api.addIssue();
    const b = api.addIssue();
    await sync.pull();
    p.linear!.label = 'build'; // renamed in the settings: running tasks keep going
    await sync.pull();
    assert.ok((await store.list('web')).every((t) => t.state === 'new'));
    a.labels = [];
    api.edit(a.id, {});
    await sync.pull();
    const ta = await store.byLinearId(a.id);
    const tb = await store.byLinearId(b.id);
    assert.equal(ta!.state, 'cancelled');
    assert.equal(tb!.state, 'new');
    assert.ok(api.factoryComments(a.id).some((c) => /label was removed/.test(c.body)));
    assert.equal(api.issues.get(a.id)!.state, 'Canceled');
  });
});

describe('Linear sync: trouble', () => {
  it('does not comment on every poll when the expected status does not exist in the team', async () => {
    const { store, api, sync } = await setup();
    api.states = ['Todo', 'In Progress', 'In Review', 'Done', 'Canceled']; // a stock team: no Plan review, no Approved
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    await inReview(store, sync, t.id, ['src/a.ts']);
    api.move(issue.id, 'In Progress', 'bob@example.com');
    for (let i = 0; i < 4; i++) await sync.pull();
    const moved = api.factoryComments(issue.id).filter((c) => /moved/.test(c.body));
    assert.ok(moved.length <= 1, `${moved.length} "moved" comments`);
  });

  it('keeps a /approve for the next poll when the policy cannot be read', async () => {
    let fail = true;
    const { store, api, sync } = await setup(async () => {
      if (fail) throw new Error('GitHub 502');
      return policy;
    });
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    const p = await store.transition(t.id, ['new'], 'planning', {}, { type: 't' });
    const r = await store.transition(t.id, ['planning'], 'plan_review', { plan: 'The plan', planHash: 'h', planFiles: ['src/auth/a.ts'], planBodyHash: p!.bodyHash }, { type: 't' });
    fail = false;
    await sync.push(r!, { plan: true });
    fail = true;
    api.personComment(issue.id, '/approve', 'sara@example.com');
    await assert.rejects(sync.pull(), /GitHub 502/);
    fail = false;
    await sync.pull();
    assert.equal((await store.get(t.id))!.state, 'approved');
  });

  it('posts the plan on a later poll when the first try fails, and only then accepts /approve', async () => {
    const { store, api, sync } = await setup();
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    api.failComments = 1;
    await assert.rejects(inReview(store, sync, t.id, ['src/a.ts']), /503/);
    assert.equal(api.factoryComments(issue.id).filter((c) => /Plan for approval/.test(c.body)).length, 0);
    await sync.pull();
    assert.equal(api.factoryComments(issue.id).filter((c) => /Plan for approval/.test(c.body)).length, 1);
    api.personComment(issue.id, '/approve', 'dev@example.com');
    await sync.pull();
    assert.equal((await store.get(t.id))!.state, 'approved');
  });

  it('forgets the old plan watermark when a new plan is being written', async () => {
    const { store, api, sync } = await setup();
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    await inReview(store, sync, t.id, ['src/a.ts']);
    api.personComment(issue.id, '/revise smaller please', 'dev@example.com');
    await sync.pull();
    const planning = (await store.get(t.id))!;
    assert.equal(planning.state, 'planning');
    api.personComment(issue.id, '/approve', 'dev@example.com'); // written before the new plan exists
    api.failComments = 1;
    const next = await store.transition(t.id, ['planning'], 'plan_review', { plan: 'Plan v2', planHash: 'h2', planFiles: ['src/a.ts'], planBodyHash: planning.bodyHash }, { type: 't' });
    await assert.rejects(sync.push(next!, { plan: true }));
    await sync.pull(); // posts plan v2 now; the earlier /approve must not count
    assert.equal((await store.get(t.id))!.state, 'plan_review');
  });
});

describe('Linear sync: only your issues', () => {
  const mate = { assigneeId: 'u-mate', creatorId: 'u-mate' };
  const skipped = async (store: TaskStore) => (JSON.parse((await store.getCursor(skippedKey('web'))) || '[]') as { key: string }[]).map((i) => i.key);

  it('takes only issues assigned to you, or your own that nobody has, which it assigns to you', async () => {
    const { store, api, sync } = await setup();
    const mine = api.addIssue({ assigneeId: 'u-me', creatorId: 'u-mate' });
    const unassigned = api.addIssue({ assigneeId: null });
    const theirs = api.addIssue(mate);
    const nobodys = api.addIssue({ assigneeId: null, creatorId: 'u-mate' });
    const yoursGivenAway = api.addIssue({ assigneeId: 'u-mate', creatorId: 'u-me' });
    assert.equal((await sync.pull()).created, 2);
    assert.deepEqual((await store.list('web')).map((t) => t.linearKey).sort(), [mine.identifier, unassigned.identifier]);
    assert.equal(api.issues.get(unassigned.id)!.assigneeId, 'u-me');
    for (const i of [theirs, nobodys, yoursGivenAway]) {
      assert.equal(api.factoryComments(i.id).length, 0);
      assert.equal(api.issues.get(i.id)!.state, 'Todo');
    }
    assert.equal(api.issues.get(nobodys.id)!.assigneeId, null);
    assert.deepEqual(await skipped(store), [theirs.identifier, nobodys.identifier, yoursGivenAway.identifier]);
  });

  it('picks an issue up once it is assigned to you, and stops listing it as skipped', async () => {
    const { store, api, sync } = await setup();
    const later = api.addIssue(mate);
    const unlabelled = api.addIssue(mate);
    const finished = api.addIssue(mate);
    api.addIssue();
    await sync.pull();
    assert.equal((await skipped(store)).length, 3);
    api.edit(later.id, { assigneeId: 'u-me' });
    api.edit(unlabelled.id, { labels: [] });
    api.edit(finished.id, { state: 'Done' });
    assert.equal((await sync.pull()).created, 1);
    assert.deepEqual(await skipped(store), []);
  });

  it('takes every labelled issue when the project says so, and assigns none', async () => {
    const { store, api, sync, p } = await setup();
    const theirs = api.addIssue(mate);
    await sync.pull();
    assert.equal((await store.list('web')).length, 0);
    p.linear!.issues = 'all';
    assert.equal((await sync.pull()).created, 1);
    assert.deepEqual(await skipped(store), []);
    assert.equal(api.issues.get(theirs.id)!.assigneeId, 'u-mate');
  });

  it('assigns the issue of a dashboard task to you', async () => {
    const { store, api, sync } = await setup();
    const t = await store.create({ project: 'web', source: 'dashboard', title: 'From the dashboard', body: 'b' });
    await sync.createFor(t);
    assert.equal(api.issues.get((await store.get(t.id))!.linearId!)!.assigneeId, 'u-me');
  });

  it('stops a task whose issue is given to someone else, leaving the issue status to them', async () => {
    const { store, api, sync } = await setup();
    const issue = api.addIssue();
    await sync.pull();
    const [t] = await store.list('web');
    await inReview(store, sync, t.id, ['README.md']);
    api.edit(issue.id, { assigneeId: 'u-mate' });
    api.personComment(issue.id, '/approve', 'mate@example.com');
    await sync.pull();
    assert.equal((await store.get(t.id))!.state, 'cancelled');
    assert.equal(api.issues.get(issue.id)!.state, 'Plan review');
    assert.equal(api.factoryComments(issue.id).filter((c) => /no longer assigned to Dev/.test(c.body)).length, 1);
    // Whatever the new owner does with it afterwards is theirs: nothing more is said or moved.
    const said = api.factoryComments(issue.id).length;
    api.move(issue.id, 'In Progress', 'mate@example.com');
    await sync.pull();
    await sync.push((await store.get(t.id))!, { comment: 'late note' });
    assert.equal(api.factoryComments(issue.id).length, said);
    assert.equal(api.issues.get(issue.id)!.state, 'In Progress');
    // Assigned back: the stopped task stays stopped, said once.
    api.edit(issue.id, { assigneeId: 'u-me' });
    await sync.pull();
    api.edit(issue.id, { title: 'again' });
    await sync.pull();
    assert.equal(api.factoryComments(issue.id).filter((c) => /open a new issue/.test(c.body)).length, 1);
    assert.equal((await store.list('web')).length, 1);
  });

  it('assigns your unassigned issue back to you, and stops on one that is not yours once unassigned', async () => {
    const { store, api, sync } = await setup();
    const own = api.addIssue();
    const given = api.addIssue({ creatorId: 'u-mate' });
    await sync.pull();
    api.edit(own.id, { assigneeId: null });
    api.edit(given.id, { assigneeId: null });
    await sync.pull();
    assert.equal(api.issues.get(own.id)!.assigneeId, 'u-me');
    assert.equal((await store.byLinearId(own.id))!.state, 'new');
    assert.equal((await store.byLinearId(given.id))!.state, 'cancelled');
  });

  it('lets tasks that were already running carry on, assigned or not', async () => {
    const { store, api, sync, p } = await setup();
    p.linear!.issues = 'all';
    const theirs = api.addIssue(mate);
    const open = api.addIssue({ assigneeId: null, creatorId: 'u-mate' });
    await sync.pull();
    p.linear!.issues = undefined;
    api.edit(theirs.id, {});
    await sync.pull();
    assert.ok((await store.list('web')).every((t) => t.state === 'new'));
    assert.equal(api.issues.get(open.id)!.assigneeId, null);
  });

  it('counts /approve, /revise and a move to Approved only from you or an approver the policy names', async () => {
    const { store, api, sync } = await setup();
    const a = api.addIssue();
    const b = api.addIssue();
    await sync.pull();
    const [tb, ta] = await store.list('web');
    await inReview(store, sync, ta.id, ['README.md']);
    await inReview(store, sync, tb.id, ['README.md']);
    api.personComment(a.id, '/approve', 'mate@example.com');
    api.personComment(a.id, '/revise do it my way', 'sara@example.com'); // named, but not for this file
    api.move(b.id, 'Approved', 'mate@example.com');
    await sync.pull();
    assert.equal((await store.get(ta.id))!.state, 'plan_review');
    assert.equal((await store.get(tb.id))!.state, 'plan_review');
    assert.equal(api.issues.get(b.id)!.state, 'Plan review');
    assert.ok(api.factoryComments(a.id).some((c) => /Not approved: only Dev/.test(c.body)));
    assert.ok(api.factoryComments(a.id).some((c) => /Plan not sent back: only Dev/.test(c.body)));
    assert.ok(api.factoryComments(b.id).some((c) => /only Dev/.test(c.body)));
    api.personComment(a.id, '/approve', 'DEV@example.com');
    await sync.pull();
    assert.equal((await store.get(ta.id))!.state, 'approved');
  });
});

describe('Linear sync: updating to the owner rule', () => {
  it('does not read everything again, or say anything, for a project that was already syncing', async () => {
    const { store, api, sync } = await setup();
    api.addIssue();
    await sync.pull();
    await store.setCursor('linear:scope:web', JSON.stringify(['ENG', 'factory', null]));
    const since: (string | null)[] = [];
    const real = api.listIssues.bind(api);
    api.listIssues = async (team, label, from, project) => (since.push(from), real(team, label, from, project));
    await sync.pull();
    assert.ok(since[0]);
  });
});

describe('Linear sync: an issue someone else wrote', () => {
  it('waits for a person, whether it was opened by a teammate or by nobody Linear names', async () => {
    const { store, api, sync } = await setup();
    api.addIssue({ title: 'Mine' });
    api.addIssue({ title: 'Teammate', creatorId: 'u-omar' });
    api.addIssue({ title: 'Integration', creatorId: null });
    await sync.pull();
    const tasks = await store.list('web');
    const marked = async (title: string) => Boolean(await store.getCursor(needsPersonKey(tasks.find((t) => t.title === title)!.id)));
    assert.equal(await marked('Mine'), false);
    assert.equal(await marked('Teammate'), true);
    assert.equal(await marked('Integration'), true);
  });

  it('is also held when every issue on the team is taken', async () => {
    const { store, api, sync, p } = await setup();
    p.linear!.issues = 'all';
    api.addIssue({ creatorId: 'u-omar', assigneeId: 'u-omar' });
    await sync.pull();
    const [t] = await store.list('web');
    assert.ok(await store.getCursor(needsPersonKey(t.id)));
  });

  it('takes an edit until the build starts, then keeps the text you approved', async () => {
    const { store, api, sync } = await setup();
    const issue = api.addIssue({ creatorId: 'u-omar', description: 'First' });
    await sync.pull();
    const [t] = await store.list('web');
    api.edit(issue.id, { description: 'Second' });
    await sync.pull();
    assert.equal((await store.get(t.id))!.body, 'Second');
    await inReview(store, sync, t.id, ['src/x.ts']);
    await store.transition(t.id, ['plan_review'], 'approved', {}, { type: 'task.approved' });
    await store.transition(t.id, ['approved'], 'building', {}, { type: 'task.building' });
    api.edit(issue.id, { title: 'Changed', description: 'Do something else' });
    await sync.pull();
    const cur = (await store.get(t.id))!;
    assert.deepEqual([cur.body, cur.title], ['Second', 'Issue 1']);
  });
});
