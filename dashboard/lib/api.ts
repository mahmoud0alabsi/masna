// The only way the app talks to the engine. Reads throw on failure; actions never do.

import type { ActionResult } from '@api/types.ts';
import { BASE } from './base.ts';

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export function toLogin(): void {
  const here = location.pathname + location.search;
  location.href = `${BASE}/login?next=${encodeURIComponent(here)}`;
}

async function errorText(r: Response): Promise<string> {
  try {
    const body = await r.json();
    if (body && typeof body.error === 'string') return body.error;
  } catch {
    // not JSON
  }
  return `The factory answered ${r.status}.`;
}

export async function getJson<T>(path: string, f: Fetch = fetch): Promise<T> {
  const r = await f(path, { headers: { accept: 'application/json' }, credentials: 'same-origin' });
  if (r.status === 401) {
    toLogin();
    throw new Error('Sign-in required.');
  }
  if (!r.ok) throw new Error(await errorText(r));
  return (await r.json()) as T;
}

export async function postAction(path: string, body: object, csrf: string, f: Fetch = fetch): Promise<ActionResult> {
  let r: Response;
  try {
    r = await f(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify(body),
    });
  } catch (e) {
    return { ok: false, status: 0, error: `Could not reach the factory: ${(e as Error).message}` };
  }
  if (r.status === 401) {
    toLogin();
    return { ok: false, status: 401, error: 'Sign-in required.' };
  }
  if (r.ok) {
    try {
      return (await r.json()) as ActionResult;
    } catch {
      return { ok: true, status: r.status };
    }
  }
  return { ok: false, status: r.status, error: await errorText(r) };
}
