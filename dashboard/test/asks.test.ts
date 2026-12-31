import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { taskAsk, refusalText } from '../lib/api.ts';
import { describeEvent, eventLabel } from '../lib/events.ts';
import { findingList, findingOffer, fixPickLabel, standing, findingView } from '../lib/findings.ts';
import { noteOffer, retryLabel } from '../lib/taskHead.ts';

const f = (o: object = {}) => ({ severity: 'minor', message: 'From and To default to the same account. Move To off From.', key: 'k1', ...o }) as never;
const ASKS = { fix: null, dismiss: null, hint: 'Only a stuck task takes a hint.', moreRounds: null, accept: null };
const task = (o: object = {}) => ({ id: 17, state: 'pr_open', source: 'dashboard', prNumber: 31, stuckReason: null, resumeState: null, fixRounds: 0, fixGrant: 2, ...o });
const detail = (t: object = {}, o: object = {}) => ({ task: task(t), pr: { state: 'open', waiting: 'needs_you', checks: [], checksLive: false }, runs: [], need: null, canApproveHere: true, approveNote: '', asks: ASKS, ...o }) as never;

describe('a finding the person set aside', () => {
  it('moves from worth a look to settled, and the counts say so', () => {
    const l = findingList([f({ key: 'a' }), f({ key: 'b', dismissed: { by: 'me@x.com', at: '' } }), f({ key: 'c', debate: 'downgraded' })]);
    assert.deepEqual(l.look.map((x) => x.key), ['a']);
    assert.deepEqual(l.settled.map((x) => [x.key, x.dismissed]), [['b', true], ['c', undefined]]);
    assert.equal(l.count, '1 worth a look, 1 minor and settled, 1 dismissed by you');
    assert.equal(l.settledLabel, '1 minor and settled, 1 dismissed by you');
    assert.equal(findingList([f({ dismissed: { by: 'me', at: '' } })]).count, '1 dismissed by you');
    assert.equal(findingList([f({ debate: 'downgraded' })]).settledLabel, '1 minor and settled');
  });

  it('is settled even when it was blocking', () => {
    assert.equal(standing({ severity: 'blocking', dismissed: { by: 'me', at: '' } }), false);
    assert.equal(standing({ severity: 'blocking' }), true);
    assert.equal(standing({ severity: 'minor', debate: 'downgraded' }), false);
    assert.equal(findingList([f({ severity: 'blocking', dismissed: { by: 'me', at: '' } })]).look.length, 0);
  });
});

describe('what one finding offers', () => {
  it('both actions while the pull request waits for the person', () => {
    assert.deepEqual(findingOffer(f(), 'pr_open', ASKS), { fix: { blocked: null }, dismiss: true, restore: false });
  });

  it('keeps the fix button and says why when the engine would refuse it', () => {
    const why = 'Masna did not open this pull request, so it does not change its code.';
    assert.deepEqual(findingOffer(f(), 'pr_open', { ...ASKS, fix: why }), { fix: { blocked: why }, dismiss: true, restore: false });
  });

  it('only bringing back for one that is set aside', () => {
    assert.deepEqual(findingOffer(f({ dismissed: true }), 'pr_open', ASKS), { fix: null, dismiss: false, restore: true });
    assert.deepEqual(findingOffer(f({ dismissed: true }), 'stuck', ASKS), { fix: null, dismiss: false, restore: true });
  });

  it('no setting aside for one the challenger already talked down, and a fix on a stuck task only when the engine takes one', () => {
    assert.deepEqual(findingOffer(f(), 'pr_open', ASKS, true), { fix: { blocked: null }, dismiss: false, restore: false });
    assert.deepEqual(findingOffer(f(), 'stuck', ASKS), { fix: { blocked: null }, dismiss: true, restore: false });
    assert.deepEqual(findingOffer(f(), 'stuck', { ...ASKS, fix: 'stopped earlier' }), { fix: null, dismiss: true, restore: false });
  });

  it('nothing while agents work, once the task is finished, for a finding with no name, or for someone who may not ask', () => {
    for (const state of ['fixing', 'reviewing', 'building', 'done', 'cancelled', 'plan_review']) assert.deepEqual(findingOffer(f(), state, ASKS), { fix: null, dismiss: false, restore: false }, state);
    assert.deepEqual(findingOffer(f({ key: undefined }), 'pr_open', ASKS), { fix: null, dismiss: false, restore: false });
    const who = 'Set MASNA_USER to your email to ask here.';
    assert.deepEqual(findingOffer(f(), 'pr_open', { ...ASKS, fix: who, dismiss: who }), { fix: { blocked: who }, dismiss: false, restore: false });
  });

  it('offers everything when the page was not told what may be asked: the engine answers', () => {
    assert.deepEqual(findingOffer(f(), 'pr_open'), { fix: { blocked: null }, dismiss: true, restore: false });
  });
});

describe('the note button on the action bar', () => {
  it('is Send back with a note on a pull request that waits for the person', () => {
    assert.deepEqual(noteOffer(detail(), true), { kind: 'send-back', label: 'Send back with a note', short: 'Send back', blocked: null });
  });

  it('is not there when the pull request does not wait for them, has an agent at work, or is not Masna’s', () => {
    assert.equal(noteOffer(detail({}, { pr: { state: 'open', waiting: 'auto_merging', checks: [], checksLive: false } }), true), null);
    assert.equal(noteOffer(detail({}, { runs: [{ endedAt: null }] }), true), null);
    assert.equal(noteOffer(detail({ source: 'pr' }), true), null);
    assert.equal(noteOffer(detail({ state: 'fixing' }), true), null);
    assert.equal(noteOffer(detail({ state: 'done' }), true), null);
  });

  it('stays, with the reason, when the engine would refuse', () => {
    const who = 'Set MASNA_USER to your email to ask here.';
    assert.equal(noteOffer(detail({}, { asks: { ...ASKS, fix: who } }), false)!.blocked, who);
    assert.match(noteOffer(detail({}, { asks: undefined }), false)!.blocked!, /approves plans/);
  });

  it('is Give the agents a hint on a task stuck where an agent builds or fixes', () => {
    const stuck = (resumeState: string, asks: object = {}) => detail({ state: 'stuck', resumeState, fixRounds: 2 }, { pr: null, asks: { ...ASKS, hint: null, moreRounds: 2, ...asks } });
    assert.deepEqual(noteOffer(stuck('fixing'), true), { kind: 'hint', label: 'Give the agents a hint', short: 'Give a hint', blocked: null });
    assert.equal(noteOffer(stuck('building'), true)!.kind, 'hint');
    assert.equal(noteOffer(stuck('planning'), true), null, 'no agent that would read it');
    assert.equal(noteOffer(stuck('fixing', { hint: 'Set MASNA_USER to your email to ask here.' }), false)!.blocked, 'Set MASNA_USER to your email to ask here.');
  });

  it('the retry beside it says how many rounds it allows', () => {
    const t = task({ state: 'stuck', resumeState: 'fixing', fixRounds: 2 }) as never;
    assert.equal(retryLabel(t, 2), 'Allow 2 more rounds');
    assert.equal(retryLabel(t, 1), 'Allow 1 more round');
    assert.equal(retryLabel(t, null), 'Allow more fix rounds');
    assert.equal(retryLabel(task({ state: 'stuck', resumeState: 'building' }) as never, null), 'Retry');
    assert.equal(retryLabel(task({ state: 'pr_open' }) as never, 2), 'Retry');
  });
});

describe('asking the engine', () => {
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const sent = async (call: (f: (u: string, init?: RequestInit) => Promise<Response>) => Promise<unknown>) => {
    let seen: { url: string; init?: RequestInit } | undefined;
    await call(async (url, init) => ((seen = { url, init }), reply(200, { ok: true, status: 200 })));
    return [seen!.url, seen!.init!.method, new Headers(seen!.init!.headers).get('x-csrf-token'), seen!.init!.body];
  };

  it('each ask is one POST with the token, naming the finding by its key', async () => {
    assert.deepEqual(await sent((f) => taskAsk.fix(17, ['k1', 'k2'], 'tok', f)), ['/api/tasks/17/findings/fix', 'POST', 'tok', '{"keys":["k1","k2"]}']);
    assert.deepEqual(await sent((f) => taskAsk.dismiss(17, 'k1', 'tok', f)), ['/api/tasks/17/findings/dismiss', 'POST', 'tok', '{"key":"k1"}']);
    assert.deepEqual(await sent((f) => taskAsk.restore(17, 'k1', 'tok', f)), ['/api/tasks/17/findings/restore', 'POST', 'tok', '{"key":"k1"}']);
    assert.deepEqual(await sent((f) => taskAsk.sendBack(17, 'Use tabs.', 'tok', f)), ['/api/tasks/17/send-back', 'POST', 'tok', '{"note":"Use tabs."}']);
    assert.deepEqual(await sent((f) => taskAsk.hint(17, 'Read the theme.', 2, 'tok', f)), ['/api/tasks/17/hint', 'POST', 'tok', '{"note":"Read the theme.","rounds":2}']);
  });

  it('a refusal comes back with the engine’s reason', async () => {
    const r = await taskAsk.fix(17, ['k1'], 'tok', async () => reply(409, { ok: false, status: 409, error: 'Docker is not running, and the agents work in it. Start Docker, then ask again.' }));
    assert.equal(r.ok, false);
    assert.equal(refusalText(r), 'Docker is not running, and the agents work in it. Start Docker, then ask again.');
    assert.equal(refusalText({ ok: false, status: 500 }), 'Masna refused.');
  });
});

describe('the new events in History', () => {
  const line = (type: string, payload: object) => {
    const d = describeEvent(type, payload, 'me@x.com');
    return `${d.name}: ${d.text}`;
  };
  it('say who asked and what for', () => {
    assert.equal(line('task.fix_requested', { task: 17, pr: 31, by: 'me@x.com', findings: [{ message: 'An empty export writes no header row.' }] }), 'You: Asked the agent to fix a finding on PR #31: “An empty export writes no header row.”');
    assert.equal(line('task.fix_requested', { task: 17, pr: 31, by: 'me@x.com', findings: [{}, {}] }), 'You: Asked the agent to fix 2 findings on PR #31');
    assert.equal(line('task.sent_back', { task: 17, pr: 31, by: 'me@x.com', note: 'Write the header row even when there are no rows.' }), 'You: Sent PR #31 back with a note: “Write the header row even when there are no rows.”');
    assert.equal(line('task.hint', { task: 17, by: 'me@x.com', note: 'Read the colour from the theme.' }), 'You: Gave the agents a hint: “Read the colour from the theme.”');
    assert.equal(line('task.finding_dismissed', { task: 17, by: 'me@x.com', finding: { message: 'The file name has no date.' } }), 'You: Said a finding is not a problem: “The file name has no date.”');
    assert.equal(line('task.finding_restored', { task: 17, by: 'me@x.com', finding: { message: 'The file name has no date.' } }), 'You: Brought a finding back: “The file name has no date.”');
    assert.equal(line('task.retried', { task: 17, by: 'me@x.com', more: 2 }), 'You: Allowed 2 more fix rounds');
    assert.equal(line('task.retried', { task: 17, by: 'me@x.com' }), 'You: Retried the task');
  });

  it('have labels of their own', () => {
    assert.equal(eventLabel('task.fix_requested'), 'Fix asked of the agent');
    assert.equal(eventLabel('task.sent_back'), 'Pull request sent back with a note');
    assert.equal(eventLabel('task.hint'), 'Hint given to the agents');
    assert.equal(eventLabel('task.finding_dismissed'), 'Finding set aside');
    assert.equal(eventLabel('task.finding_restored'), 'Finding brought back');
  });
});

describe('findings picked to fix together', () => {
  it('says how many, and that several go as one round', () => {
    assert.equal(fixPickLabel(1), '1 finding picked');
    assert.equal(fixPickLabel(3), '3 findings picked, sent as one round');
  });
  it('sends every picked key in one request', async () => {
    const calls: { url: string; body: string }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => {
      calls.push({ url: String(url), body: init.body });
      return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as never;
    try {
      await taskAsk.fix(17, ['a', 'b', 'c'], 'x');
    } finally {
      globalThis.fetch = real;
    }
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(calls[0]!.body).keys, ['a', 'b', 'c']);
  });
});

describe('a finding\'s priority', () => {
  it('is kept on its row, for the badge', () => {
    assert.equal(findingList([f({ priority: 3 })]).look[0]!.priority, 3);
    assert.equal('priority' in findingList([f()]).look[0]!, false);
  });
});

describe('the findings of the Review tab, in sections and as one list', () => {
  const f = (message: string, over: object = {}) => ({ severity: 'blocking' as const, priority: 4 as const, file: 'a.ts', message, key: message, ...over });
  const rounds = [
    { n: 1, findings: [{ ...f('leak'), status: 'fixed' as const, closed: 2 }, { ...f('unproven'), status: 'fixed' as const, closed: 2, check: true }, { ...f('slow'), status: 'open' as const }, { ...f('noise'), status: 'dismissed' as const }] },
    { n: 2, findings: [{ ...f('new'), status: 'open' as const }] },
  ];
  const titles = (v: ReturnType<typeof findingView>) => v.sections.map((s) => [s.title, s.rows.map((r) => r.title)]);

  it('puts what is being fixed first and keeps the rest listed, highest priority first', () => {
    const now = [f('small', { severity: 'minor', priority: 2, askedBy: 'me' }), f('big', { priority: 5 }), f('middle', { priority: 3 }), f('top', { askedBy: 'me' })];
    const v = findingView(now, undefined, 'fixing');
    assert.deepEqual(titles(v), [['Being fixed now', ['top', 'small']], ['Still open', ['big', 'middle']]]);
    assert.equal(v.worth, 4);
    assert.deepEqual(v.sections[0]!.rows.map((r) => r.status), ['Being fixed', 'Being fixed']);
    assert.deepEqual(v.sections[1]!.rows.map((r) => r.status), [undefined, undefined]);
  });

  it('in one list nothing moves when a fix starts: only the label changes', () => {
    const now = [f('big', { priority: 5 }), f('top', { askedBy: 'me' }), f('middle', { priority: 3 })];
    assert.deepEqual(titles(findingView(now, undefined, 'fixing', 'list')), [['', ['big', 'top', 'middle']]]);
    assert.deepEqual(findingView(now, undefined, 'fixing', 'list').sections[0]!.rows.map((r) => r.status), ['Open', 'Being fixed', 'Open']);
    assert.deepEqual(titles(findingView(now.map((x) => ({ ...x, askedBy: undefined })), undefined, 'pr_open', 'list')), [['', ['big', 'top', 'middle']]]);
  });

  it("in the workflow's own fix round, what blocks is being fixed", () => {
    const v = findingView([f('bug'), f('nit', { severity: 'minor', priority: 1 })], undefined, 'fixing');
    assert.deepEqual(titles(v), [['Being fixed now', ['bug']], ['Still open', ['nit']]]);
  });

  it('folds what is fixed, set aside or settled, and says which round a later finding came in', () => {
    const v = findingView([f('slow'), f('new'), f('talked down', { severity: 'minor', priority: 2, debate: 'downgraded' })], rounds, 'pr_open');
    assert.deepEqual(titles(v), [['Still open', ['slow', 'new']]]);
    assert.deepEqual(v.sections[0]!.rows.map((r) => r.status), [undefined, 'Raised in round 2']);
    assert.equal(v.foldedLabel, '2 fixed, 1 set aside, 1 minor and settled');
    assert.deepEqual(v.folded.map((r) => [r.title, r.status]), [['leak', 'Fixed in round 2'], ['unproven', "Cleared by Masna's check in round 2"], ['noise', undefined], ['talked down', undefined]]);
    assert.equal(v.folded.find((r) => r.title === 'noise')!.dismissed, true);
    assert.equal(v.folded.find((r) => r.title === 'leak')!.key, undefined, 'nothing to do on a fixed one');
    assert.equal(v.count, '2 worth a look, 2 fixed, 1 set aside, 1 minor and settled');
  });

  it('keeps one still open in the history, with nothing to send, and one with no round at all', () => {
    const v = findingView([f('new'), f('escape commas', { author: 'sara', priority: undefined })], rounds, 'pr_open');
    assert.deepEqual(v.sections[0]!.rows.map((r) => [r.title, r.key]), [['escape commas', 'escape commas'], ['new', 'new'], ['slow', undefined]]);
  });

  it('says so when there is nothing', () => {
    assert.equal(findingView([], undefined, 'pr_open').count, 'Nothing found');
  });
});

describe('a finding given in parts', () => {
  it('shows its title, problem and fix apart', () => {
    const row = findingList([{ severity: 'blocking', title: 'Empty file crashes', problem: 'An empty upload throws.', fix: 'Return early.', message: 'all of it' }]).look[0];
    assert.deepEqual([row.title, row.rest, row.problem, row.fix], ['Empty file crashes', '', 'An empty upload throws.', 'Return early.']);
  });
});
