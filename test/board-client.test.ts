import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BoardClient, parseBoardUrl } from '../src/board/client.ts';

function client(answer: (query: string, variables: any) => unknown, boardUrl = 'https://github.com/users/dev/projects/2/views/1', apiUrl?: string) {
  const calls: { url: string; auth: string; query: string; variables: any }[] = [];
  const fetchFn = (async (url: string, init: any) => {
    const b = JSON.parse(init.body);
    calls.push({ url, auth: init.headers.Authorization, query: b.query, variables: b.variables });
    return new Response(JSON.stringify(answer(b.query, b.variables)));
  }) as unknown as typeof fetch;
  return { calls, api: new BoardClient({ token: 'ghp_secret', boardUrl, apiUrl, fetchFn }) };
}

describe('board client', () => {
  it('reads project addresses', () => {
    assert.deepEqual(parseBoardUrl('https://github.com/users/dev/projects/2/views/1?pane=info'), { ownerKind: 'user', owner: 'dev', number: 2 });
    assert.deepEqual(parseBoardUrl('https://github.com/orgs/acme/projects/10'), { ownerKind: 'organization', owner: 'acme', number: 10 });
    assert.equal(parseBoardUrl('https://github.com/dev/repo/projects/2'), null);
  });

  it('reads the board and every kind of card', async () => {
    const { api, calls } = client((q) =>
      q.includes('projectV2(number')
        ? { data: { user: { projectV2: { id: 'PVT_1', title: 'Work', field: { id: 'F', options: [{ id: 'o1', name: 'Todo' }] } } } } }
        : {
            data: { node: { items: { pageInfo: { hasNextPage: false }, nodes: [
              { id: 'PVTI_1', databaseId: 11, type: 'DRAFT_ISSUE', isArchived: false, fieldValueByName: { name: 'Todo' }, content: { id: 'DI_1', title: 'Draft', body: 'b' } },
              { id: 'PVTI_2', databaseId: 12, type: 'ISSUE', isArchived: true, fieldValueByName: null, content: { title: 'Bug', body: '', url: 'https://github.com/dev/r/issues/1', number: 1, repository: { nameWithOwner: 'dev/r' }, author: { login: 'x' } } },
              { id: 'PVTI_3', databaseId: 13, type: 'REDACTED', isArchived: false, content: null },
              { id: 'PVTI_4', databaseId: 14, type: 'PULL_REQUEST', isArchived: false, content: { title: 'PR' } },
            ] } } },
            errors: [{ message: 'Resource not accessible', path: ['node', 'items', 'nodes', 2, 'content'] }],
          },
    );
    assert.deepEqual((await api.board()).columns, [{ id: 'o1', name: 'Todo' }]);
    const items = await api.items('PVT_1');
    assert.deepEqual(items.map((i) => i.kind), ['draft', 'issue', 'redacted', 'other']);
    assert.equal(items[0].url, 'https://github.com/users/dev/projects/2?pane=item&itemId=11');
    assert.deepEqual([items[1].archived, items[1].status, items[1].issue], [true, null, { number: 1, repo: 'dev/r', author: 'x' }]);
    assert.equal(calls[0].url, 'https://api.github.com/graphql');
    assert.equal(calls[0].auth, 'Bearer ghp_secret');
  });

  it('never shows the token in an error', async () => {
    const { api } = client(() => ({ errors: [{ message: 'bad token ghp_secret' }] }));
    await assert.rejects(api.board(), (e: Error) => !e.message.includes('ghp_secret') && e.message.includes('***'));
  });

  it('remembers how many requests GitHub says are left, and how long to wait when it refuses', async () => {
    let answer = new Response(JSON.stringify({ data: { viewer: { login: 'dev' } } }), { headers: { 'x-ratelimit-remaining': '42', 'x-ratelimit-limit': '5000', 'x-ratelimit-reset': '1800000000' } });
    const api = new BoardClient({ token: 't', boardUrl: 'https://github.com/users/dev/projects/2', fetchFn: (async () => answer) as unknown as typeof fetch });
    assert.equal(api.limit(), null);
    await api.viewer();
    assert.deepEqual(api.limit(), { remaining: 42, limit: 5000, resetAt: 1_800_000_000_000 });
    answer = new Response('slow down', { status: 403, headers: { 'retry-after': '90' } });
    const before = Date.now();
    await assert.rejects(api.board());
    assert.equal(api.limit()!.remaining, 0);
    assert.ok(api.limit()!.resetAt >= before + 90_000);
  });

  it('uses the GraphQL address of GitHub Enterprise Server', async () => {
    const { api, calls } = client(() => ({ data: { viewer: { login: 'dev' } } }), undefined, 'https://ghe.example.com/api/v3');
    assert.equal(await api.viewer(), 'dev');
    assert.equal(calls[0].url, 'https://ghe.example.com/api/graphql');
  });
});
