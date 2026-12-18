import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GitHubWriter } from '../src/hosts/github.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('review feedback from GitHub', () => {
  it('reads inline comments and review texts, without bots or approvals', async () => {
    const urls: string[] = [];
    const w = new GitHubWriter({
      apiUrl: 'https://api.github.com', repo: 'acme/web', token: 't',
      fetchFn: async (url) => {
        urls.push(String(url));
        if (String(url).includes('/comments?')) {
          return json([
            { id: 1, user: { login: 'sara', type: 'User' }, body: 'rename this', path: 'src/a.ts', line: 4, created_at: '2026-12-18T08:00:00Z', html_url: 'u1' },
            { id: 2, user: { login: 'ci[bot]', type: 'Bot' }, body: 'coverage dropped', path: 'src/a.ts', line: 1, created_at: '2026-12-18T08:00:00Z' },
          ]);
        }
        if (String(url).includes('/reviews?')) {
          return json([
            { id: 3, user: { login: 'sara', type: 'User' }, state: 'CHANGES_REQUESTED', body: 'Please add a test', submitted_at: '2026-12-18T08:01:00Z' },
            { id: 4, user: { login: 'sara', type: 'User' }, state: 'APPROVED', body: 'LGTM', submitted_at: '2026-12-18T08:02:00Z' },
            { id: 5, user: { login: 'sara', type: 'User' }, state: 'COMMENTED', body: '', submitted_at: '2026-12-18T08:03:00Z' },
          ]);
        }
        return json({ permission: String(url).includes('/sara/') ? 'write' : 'read' });
      },
    });
    const all = await w.reviewFeedback(41);
    assert.deepEqual(all.map((c) => [c.id, c.author, c.file, c.line]), [['c1', 'sara', 'src/a.ts', 4], ['r3', 'sara', undefined, undefined]]);
    assert.ok(urls.every((u) => u.startsWith('https://api.github.com/repos/acme/web/pulls/41/')));
    assert.equal(await w.canWrite('sara'), true);
    assert.equal(await w.canWrite('stranger'), false);
  });
});
