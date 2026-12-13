import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GitHubWriter } from '../src/hosts/github.ts';

function recorder(isDraft = true, nodeId = 'PR_node1') {
  const calls: { url: string; method: string; body: any }[] = [];
  const fetchFn = (async (url: string, init: any) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined });
    const json = url.endsWith('/graphql') ? { data: {} } : { node_id: nodeId, draft: isDraft };
    return new Response(JSON.stringify(json), { status: 200 });
  }) as typeof fetch;
  return { calls, fetchFn };
}

describe('GitHubWriter.setDraft', () => {
  it('marks a pull request ready for review through GraphQL on github.com', async () => {
    const r = recorder();
    await new GitHubWriter({ apiUrl: 'https://api.github.com', repo: 'acme/web', token: 't', fetchFn: r.fetchFn }).setDraft(13, false);
    assert.equal(r.calls[0].url, 'https://api.github.com/repos/acme/web/pulls/13');
    assert.equal(r.calls[1].url, 'https://api.github.com/graphql');
    assert.match(r.calls[1].body.query, /markPullRequestReadyForReview/);
    assert.equal(r.calls[1].body.variables.id, 'PR_node1');
  });

  it('turns a pull request back into a draft, using /api/graphql on GitHub Enterprise Server', async () => {
    const r = recorder(false);
    await new GitHubWriter({ apiUrl: 'https://ghe.acme.test/api/v3', repo: 'acme/web', token: 't', fetchFn: r.fetchFn }).setDraft(7, true);
    assert.equal(r.calls[1].url, 'https://ghe.acme.test/api/graphql');
    assert.match(r.calls[1].body.query, /convertPullRequestToDraft/);
  });

  it('does nothing when the pull request is already in the wanted state', async () => {
    const r = recorder();
    await new GitHubWriter({ apiUrl: 'https://api.github.com', repo: 'acme/web', token: 't', fetchFn: r.fetchFn }).setDraft(13, true);
    assert.equal(r.calls.length, 1, 'only the read, no mutation');
  });

  it('reports GraphQL errors instead of passing silently', async () => {
    const fetchFn = (async (url: string) =>
      new Response(JSON.stringify(url.endsWith('/graphql') ? { errors: [{ message: 'no permission' }] } : { node_id: 'X', draft: true }), { status: 200 })) as typeof fetch;
    await assert.rejects(new GitHubWriter({ apiUrl: 'https://api.github.com', repo: 'a/b', token: 't', fetchFn }).setDraft(1, false), /no permission/);
  });
});
