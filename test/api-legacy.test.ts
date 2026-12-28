import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { legacyRedirect } from '../src/api/legacy.ts';

const tasks = async (id: number) => (id === 3 ? { project: 'web', num: 2 } : null);
const go = (path: string, search = '') => legacyRedirect(path, search, tasks);

describe('old dashboard addresses', () => {
  it('map to the new pages, keeping the query', async () => {
    const cases: [string, string, string | null][] = [
      ['/projects/web', '', '/p/web/prs'],
      ['/projects/web', '?filter=blocked', '/p/web/prs?filter=blocked'],
      ['/projects/web/prs/9', '', '/p/web/prs/9'],
      ['/projects/web/tasks', '', '/p/web/tasks'],
      ['/projects/web/tasks/new', '', '/p/web/tasks/new'],
      ['/tasks/3', '', '/p/web/tasks/2'],
      ['/tasks/99', '', null],
      ['/tasks/3/proof/shot.png', '', '/api/tasks/3/proof/shot.png'],
      ['/activity', '', '/ledger'],
      ['/app', '', '/'],
      ['/app/p/web', '?x=1', '/p/web?x=1'],
    ];
    for (const [path, search, want] of cases) assert.equal(await go(path, search), want, path + search);
  });

  it('new addresses and unknown paths are not redirected', async () => {
    for (const path of ['/p/web', '/tasks', '/tasks/new', '/login', '/', '/application', '/projects', '/projects/web/other', '/tasks/03', '/tasks/0'])
      assert.equal(await go(path), null, path);
  });

  it('an /app address never redirects off the site', async () => {
    assert.equal(await go('/app//evil.com'), '/evil.com');
    assert.equal(await go('/app///evil.com/x'), '/evil.com/x');
    for (const p of ['/app//evil.com', '/app///evil.com', '/app/%2F%2Fevil.com']) {
      const to = (await go(p))!;
      assert.ok(to.startsWith('/') && !to.startsWith('//'), `${p} -> ${to}`);
    }
  });

  it('an id that needs encoding comes back encoded', async () => {
    assert.equal(await go('/projects/a%20b/prs/2'), '/p/a%20b/prs/2');
    assert.equal(await go('/projects/a%2Fb'), '/p/a%2Fb/prs');
  });

  it('a task lookup only runs for /tasks/<n>', async () => {
    let looked = 0;
    const count = async (id: number) => { looked++; return id === 3 ? { project: 'web', num: 2 } : null; };
    await legacyRedirect('/projects/web/prs/9', '', count);
    await legacyRedirect('/app/tasks/3', '', count);
    assert.equal(looked, 0);
    assert.equal(await legacyRedirect('/tasks/3', '', count), '/p/web/tasks/2');
    assert.equal(looked, 1);
  });
});
