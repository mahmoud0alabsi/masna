import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { doneReply, feedbackFromPeople, isAcknowledgement, threadId } from '../src/tasks/pr-feedback.ts';
import type { PrComment } from '../src/tasks/types.ts';

const c = (id: string, author: string, body = 'fix this'): PrComment => ({ id, author, body, at: '2026-12-18T08:00:00Z' });

describe('PR feedback', () => {
  it('tells thank-yous and approvals from requests', () => {
    for (const b of ['LGTM', 'lgtm!', 'Thanks!', 'thank you so much', 'Looks good to me 👍', '🎉', '+1', 'Nice catch, thanks', 'شكرا']) assert.ok(isAcknowledgement(b), b);
    for (const b of ['Thanks, but rename this', 'Can you add a test?', 'nit: typo here', 'LGTM once the empty state has a message']) assert.ok(!isAcknowledgement(b), b);
  });

  it('acts only on your comments when PRs are scoped to yours, else on writers\'', async () => {
    const all = [c('c1', 'Mahmoud'), c('i2', 'sara'), c('r3', 'stranger')];
    const canWrite = async (a: string) => a !== 'stranger';
    assert.deepEqual((await feedbackFromPeople(all, { scope: 'mine', you: 'mahmoud', canWrite })).map((x) => x.id), ['c1']);
    assert.deepEqual(await feedbackFromPeople(all, { scope: 'mine', you: null, canWrite }), []);
    assert.deepEqual((await feedbackFromPeople(all, { scope: 'all', you: 'mahmoud', canWrite })).map((x) => x.id), ['c1', 'i2']);
  });

  it('replies in threads only for inline comments, and says when nothing changed', () => {
    assert.equal(threadId(c('c12', 'x')), 12);
    assert.equal(threadId(c('r12', 'x')), null);
    assert.equal(threadId(c('i12', 'x')), null);
    const body = doneReply({ outcomes: [{ comment: c('c1', 'mahmoud'), note: 'Out of scope for this task.' }], commit: 'abcdef123', commitLink: 'L', files: [], draft: true, thread: true });
    assert.match(body, /^<!-- masna:reply -->\nMasna looked at this; the PR is at \[`abcdef1`\]\(L\) with no code change for it, so the thread stays open\.\n\nOut of scope/);
    assert.match(body, /PR is a draft/);
  });
});
