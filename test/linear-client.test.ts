import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LinearClient } from '../src/linear/client.ts';

type Call = { query: string; variables: any; auth: string | null };

function fakeFetch(responses: any[], calls: Call[]): typeof fetch {
  return (async (_url: any, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ query: body.query, variables: body.variables, auth: init.headers.Authorization ?? null });
    const r = responses.shift();
    if (r?.status) return new Response(r.text ?? '', { status: r.status });
    return new Response(JSON.stringify(r), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

const node = (id: string) => ({
  id, identifier: `ENG-${id}`, title: `t${id}`, description: null, url: `https://linear.app/x/issue/ENG-${id}`,
  updatedAt: '2026-12-11T00:00:00Z', state: { name: 'Todo' }, labels: { nodes: [{ name: 'factory' }] },
});

describe('Linear client', () => {
  it('lists labelled issues of a team since a cursor, following pages', async () => {
    const calls: Call[] = [];
    const api = new LinearClient({
      apiKey: 'lin_api_SECRET',
      fetchFn: fakeFetch([
        { data: { issues: { nodes: [node('1')], pageInfo: { hasNextPage: true, endCursor: 'c1' } } } },
        { data: { issues: { nodes: [node('2')], pageInfo: { hasNextPage: false, endCursor: null } } } },
      ], calls),
    });
    const issues = await api.listIssues('ENG', 'factory', '2026-12-10T00:00:00Z');
    assert.deepEqual(issues.map((i) => i.identifier), ['ENG-1', 'ENG-2']);
    assert.equal(issues[0].description, '');
    assert.equal(issues[0].state, 'Todo');
    assert.deepEqual(issues[0].labels, ['factory']);
    assert.equal(calls[0].auth, 'lin_api_SECRET');
    assert.deepEqual(calls[0].variables.filter.team, { key: { eq: 'ENG' } });
    assert.deepEqual(calls[0].variables.filter.labels, { name: { eq: 'factory' } });
    assert.deepEqual(calls[0].variables.filter.updatedAt, { gt: '2026-12-10T00:00:00Z' });
    assert.equal(calls[1].variables.after, 'c1');
  });

  it('omits the time filter on the first sync', async () => {
    const calls: Call[] = [];
    const api = new LinearClient({ apiKey: 'k', fetchFn: fakeFetch([{ data: { issues: { nodes: [], pageInfo: { hasNextPage: false } } } }], calls) });
    await api.listIssues('ENG', 'factory', null);
    assert.equal(calls[0].variables.filter.updatedAt, undefined);
  });

  it('surfaces GraphQL errors and HTTP errors without the API key', async () => {
    const api = new LinearClient({
      apiKey: 'lin_api_SECRET',
      fetchFn: fakeFetch([{ errors: [{ message: 'Entity not found' }] }, { status: 401, text: 'bad key lin_api_SECRET' }], []),
    });
    await assert.rejects(api.comments('x'), /Linear: Entity not found/);
    await assert.rejects(api.comments('x'), (e: Error) => /Linear 401/.test(e.message) && !e.message.includes('SECRET'));
  });

  it('reads comment authors by email', async () => {
    const api = new LinearClient({
      apiKey: 'k',
      fetchFn: fakeFetch([{ data: { issue: { comments: { nodes: [{ id: 'c', body: '/approve', createdAt: 't', user: { email: 'a@b.c', name: 'A' } }] } } } }], []),
    });
    assert.deepEqual(await api.comments('i'), [{ id: 'c', body: '/approve', createdAt: 't', userEmail: 'a@b.c', userName: 'A' }]);
  });

  it('finds who last moved the issue', async () => {
    const api = new LinearClient({
      apiKey: 'k',
      fetchFn: fakeFetch([{ data: { issue: { history: { nodes: [
        { createdAt: '2026-12-11T01:00:00Z', toState: { name: 'Todo' }, actor: { email: 'a@x' } },
        { createdAt: '2026-12-11T03:00:00Z', toState: null, actor: { email: 'c@x' } },
        { createdAt: '2026-12-11T02:00:00Z', toState: { name: 'Approved' }, actor: { email: 'b@x' } },
      ] } } } }], []),
    });
    assert.deepEqual(await api.lastStateChange('i'), { toState: 'Approved', actorEmail: 'b@x', at: '2026-12-11T02:00:00Z' });
  });

  it('limits the list to one Linear project when the factory project names one', async () => {
    const calls: Call[] = [];
    const api = new LinearClient({ apiKey: 'k', fetchFn: fakeFetch([{ data: { issues: { nodes: [], pageInfo: { hasNextPage: false } } } }], calls) });
    await api.listIssues('ENG', 'factory', null, 'Nest Egg');
    assert.deepEqual(calls[0].variables.filter.project, { name: { eq: 'Nest Egg' } });
    await new LinearClient({ apiKey: 'k', fetchFn: fakeFetch([{ data: { issues: { nodes: [], pageInfo: { hasNextPage: false } } } }], calls) }).listIssues('ENG', 'factory', null);
    assert.equal(calls[1].variables.filter.project, undefined);
  });

  it('files a new issue into the named Linear project, and says so when it does not exist', async () => {
    const calls: Call[] = [];
    const api = new LinearClient({
      apiKey: 'k',
      fetchFn: fakeFetch([
        { data: { teams: { nodes: [{ id: 'team1', labels: { nodes: [{ id: 'lab1' }] }, projects: { nodes: [{ id: 'proj1' }] } }] } } },
        { data: { issueCreate: { issue: node('9') } } },
      ], calls),
    });
    await api.createIssue('ENG', 'factory', 'Title', 'Body', 'Nest Egg');
    assert.equal(calls[0].variables.project, 'Nest Egg');
    assert.deepEqual(calls[1].variables.input, { teamId: 'team1', title: 'Title', description: 'Body', labelIds: ['lab1'], projectId: 'proj1' });
    const missing = new LinearClient({ apiKey: 'k', fetchFn: fakeFetch([{ data: { teams: { nodes: [{ id: 'team1', labels: { nodes: [{ id: 'lab1' }] }, projects: { nodes: [] } }] } } }], []) });
    await assert.rejects(missing.createIssue('ENG', 'factory', 'T', 'B', 'Nope'), /no project named Nope in team ENG/);
  });

  it('creates an issue with the label, creating the label if missing', async () => {
    const calls: Call[] = [];
    const api = new LinearClient({
      apiKey: 'k',
      fetchFn: fakeFetch([
        { data: { teams: { nodes: [{ id: 'team1', labels: { nodes: [] } }] } } },
        { data: { issueLabelCreate: { issueLabel: { id: 'lab1' } } } },
        { data: { issueCreate: { issue: node('9') } } },
      ], calls),
    });
    const issue = await api.createIssue('ENG', 'factory', 'Title', 'Body');
    assert.equal(issue.identifier, 'ENG-9');
    assert.deepEqual(calls[1].variables.input, { name: 'factory', teamId: 'team1' });
    assert.deepEqual(calls[2].variables.input, { teamId: 'team1', title: 'Title', description: 'Body', labelIds: ['lab1'] });
  });
});
