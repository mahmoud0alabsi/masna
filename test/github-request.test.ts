import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';
import { watchSlow } from '../src/api/slow.ts';
import { GitHubHost } from '../src/hosts/github.ts';
import { githubFetch, githubUse } from '../src/hosts/request.ts';

const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

describe('requests to GitHub', () => {
  it('have a time limit and are counted for the request that made them', async () => {
    let signal: AbortSignal | null | undefined;
    const use = { calls: 0, ms: 0 };
    await githubUse.run(use, () => githubFetch(async (_u, init) => ((signal = init?.signal), answer({})), 'https://api.github.com/x'));
    assert.ok(signal instanceof AbortSignal);
    assert.equal(use.calls, 1);
  });

  it('read check runs and commit statuses together', async () => {
    const asked: string[] = [];
    const release: (() => void)[] = [];
    const host = new GitHubHost({ apiUrl: 'https://api.github.com', repo: 'acme/web', fetchFn: (async (url: string) => {
      asked.push(url);
      await new Promise<void>((r) => release.push(r));
      return answer(url.includes('check-runs') ? { check_runs: [] } : { statuses: [] });
    }) as typeof fetch });
    const runs = host.listChecks('abc');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(asked.length, 2);
    for (const r of release) r();
    assert.deepEqual(await runs, []);
  });
});

describe('the slow request log', () => {
  const run = (url: string, ms: number) => {
    const lines: string[] = [];
    const res = new EventEmitter();
    let t = 0;
    watchSlow({ url, method: 'GET' } as any, res as any, () => {
      const use = githubUse.getStore();
      if (use) Object.assign(use, { calls: 2, ms: 900 });
    }, (l) => lines.push(l), () => t);
    t = ms;
    res.emit('finish');
    return lines;
  };

  it('names a slow API request and its GitHub time, and nothing quick or endless', () => {
    assert.deepEqual(run('/api/tasks/4?x=1', 1200), ['slow: GET /api/tasks/4 1.2s (GitHub: 2 requests, 0.9s in all)']);
    assert.deepEqual(run('/api/tasks/4', 100), []);
    assert.deepEqual(run('/api/events', 9000), []);
  });
});
