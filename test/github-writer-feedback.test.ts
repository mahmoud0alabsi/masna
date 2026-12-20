import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GitHubWriter } from '../src/hosts/github.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('review feedback from GitHub', () => {
  it('reads inline comments, review texts and conversation comments, without bots, approvals or Masna\'s own replies', async () => {
    const urls: string[] = [];
    const w = new GitHubWriter({
      apiUrl: 'https://api.github.com', repo: 'acme/web', token: 't',
      fetchFn: async (url) => {
        urls.push(String(url));
        if (String(url).includes('/pulls/41/comments?')) {
          return json([
            { id: 1, user: { login: 'sara', type: 'User' }, body: 'rename this', path: 'src/a.ts', line: 4, created_at: '2026-12-18T08:00:00Z', html_url: 'u1' },
            { id: 2, user: { login: 'ci[bot]', type: 'Bot' }, body: 'coverage dropped', path: 'src/a.ts', line: 1, created_at: '2026-12-18T08:00:00Z' },
            { id: 6, user: { login: 'sara', type: 'User' }, body: '<!-- masna:reply -->\nMasna pushed a fix', path: 'src/a.ts', line: 4, created_at: '2026-12-18T08:05:00Z' },
          ]);
        }
        if (String(url).includes('/pulls/41/reviews?')) {
          return json([
            { id: 3, user: { login: 'sara', type: 'User' }, state: 'CHANGES_REQUESTED', body: 'Please add a test', submitted_at: '2026-12-18T08:01:00Z' },
            { id: 4, user: { login: 'sara', type: 'User' }, state: 'APPROVED', body: 'LGTM', submitted_at: '2026-12-18T08:02:00Z' },
            { id: 5, user: { login: 'sara', type: 'User' }, state: 'COMMENTED', body: '', submitted_at: '2026-12-18T08:03:00Z' },
          ]);
        }
        if (String(url).includes('/issues/41/comments?')) {
          return json([
            { id: 7, user: { login: 'sara', type: 'User' }, body: 'The empty state needs a message too', created_at: '2026-12-18T08:04:00Z', html_url: 'u7' },
            { id: 8, user: { login: 'masna-bot[bot]', type: 'Bot' }, body: '<!-- masna:gate -->\nGate passed', created_at: '2026-12-18T08:04:00Z' },
            { id: 9, user: { login: 'sara', type: 'User' }, body: '<!-- masna:own-pr-review -->\n## Masna review', created_at: '2026-12-18T08:04:00Z' },
          ]);
        }
        return json({ permission: String(url).includes('/sara/') ? 'write' : 'read' });
      },
    });
    const all = await w.reviewFeedback(41);
    assert.deepEqual(all.map((c) => [c.id, c.author, c.file, c.line]), [['c1', 'sara', 'src/a.ts', 4], ['r3', 'sara', undefined, undefined], ['i7', 'sara', undefined, undefined]]);
    assert.ok(urls.every((u) => u.startsWith('https://api.github.com/repos/acme/web/pulls/41/') || u.startsWith('https://api.github.com/repos/acme/web/issues/41/')));
    assert.equal(await w.canWrite('sara'), true);
    assert.equal(await w.canWrite('stranger'), false);
  });

  it('replies in an inline comment\'s thread, or in the conversation', async () => {
    const calls: [string, string, any][] = [];
    const w = new GitHubWriter({
      apiUrl: 'https://api.github.com', repo: 'acme/web', token: 't',
      fetchFn: async (url, init) => {
        calls.push([String(init?.method), String(url).replace('https://api.github.com/repos/acme/web', ''), init?.body ? JSON.parse(String(init.body)) : null]);
        return json({});
      },
    });
    await w.replyToReviewComment(41, 1, 'done');
    await w.postComment(41, 'done too');
    assert.deepEqual(calls, [['POST', '/pulls/41/comments/1/replies', { body: 'done' }], ['POST', '/issues/41/comments', { body: 'done too' }]]);
  });

  it('resolves the open review threads that hold the given comments, through GraphQL', async () => {
    const sent: any[] = [];
    const w = new GitHubWriter({
      apiUrl: 'https://api.github.com', repo: 'acme/web', token: 't',
      fetchFn: async (url, init) => {
        assert.equal(String(url), 'https://api.github.com/graphql');
        const b = JSON.parse(String(init?.body));
        sent.push(b);
        if (b.query.startsWith('query')) {
          return json({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
            { id: 'T1', isResolved: false, comments: { nodes: [{ databaseId: 1 }, { databaseId: 6 }] } },
            { id: 'T2', isResolved: true, comments: { nodes: [{ databaseId: 2 }] } },
            { id: 'T3', isResolved: false, comments: { nodes: [{ databaseId: 3 }] } },
          ] } } } } });
        }
        return json({ data: { resolveReviewThread: { thread: { isResolved: true } } } });
      },
    });
    assert.equal(await w.resolveReviewThreads(41, [6, 2]), 1);
    assert.deepEqual(sent[0].variables, { owner: 'acme', name: 'web', number: 41, after: null });
    assert.deepEqual(sent.slice(1).map((b) => b.variables), [{ id: 'T1' }], 'an already resolved thread and other threads are left alone');
    assert.equal(await w.resolveReviewThreads(41, []), 0);
  });

  it('keeps one factory comment on a PR: edits it when it is there, posts it when not', async () => {
    const calls: [string, string, any][] = [];
    let existing: any[] = [{ id: 9, body: 'nice' }];
    const w = new GitHubWriter({
      apiUrl: 'https://api.github.com', repo: 'acme/web', token: 't',
      fetchFn: async (url, init) => {
        calls.push([String(init?.method), String(url).replace('https://api.github.com/repos/acme/web', ''), init?.body ? JSON.parse(String(init.body)) : null]);
        return json(init?.method === 'GET' ? existing : {});
      },
    });
    await w.upsertComment(77, '<!-- m -->', 'first');
    assert.deepEqual(calls.at(-1), ['POST', '/issues/77/comments', { body: '<!-- m -->\nfirst' }]);
    existing = [{ id: 9, body: 'nice' }, { id: 12, body: '<!-- m -->\nfirst' }];
    await w.upsertComment(77, '<!-- m -->', 'second');
    assert.deepEqual(calls.at(-1), ['PATCH', '/issues/comments/12', { body: '<!-- m -->\nsecond' }]);
  });
});
