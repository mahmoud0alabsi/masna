import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getJson, postAction } from '../lib/api.ts';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('api helpers', () => {
  it('postAction sends JSON with the CSRF header and returns the server error text on 403', async () => {
    let seen: RequestInit | undefined;
    const r = await postAction('/api/kill', { project: 'web', on: false }, 'tok', async (_u, init) => {
      seen = init;
      return reply(403, { ok: false, status: 403, error: 'Set FACTORY_DASHBOARD_PASSWORD to resume' });
    });
    const h = new Headers(seen!.headers);
    assert.equal(seen!.method, 'POST');
    assert.equal(h.get('x-csrf-token'), 'tok');
    assert.equal(h.get('content-type'), 'application/json');
    assert.equal(seen!.body, JSON.stringify({ project: 'web', on: false }));
    assert.deepEqual(r, { ok: false, status: 403, error: 'Set FACTORY_DASHBOARD_PASSWORD to resume' });
  });

  it('postAction turns a network failure into an error result', async () => {
    const r = await postAction('/api/poll', {}, 't', async () => { throw new Error('offline'); });
    assert.equal(r.ok, false);
    assert.match(r.error!, /offline/);
  });

  it('getJson on 401 sends the browser to the app login with next', async () => {
    const loc = { pathname: '/app/p/web', search: '?x=1', href: '' };
    (globalThis as any).location = loc;
    await assert.rejects(getJson('/api/session', async () => reply(401, { error: 'sign in required' })));
    assert.equal(loc.href, '/app/login?next=%2Fapp%2Fp%2Fweb%3Fx%3D1');
    delete (globalThis as any).location;
  });

  it('getJson throws the server error text on other failures', async () => {
    await assert.rejects(getJson('/api/x', async () => reply(404, { error: 'not found' })), /not found/);
    assert.deepEqual(await getJson('/api/x', async () => reply(200, { a: 1 })), { a: 1 });
  });
});
