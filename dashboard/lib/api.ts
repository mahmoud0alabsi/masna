// The only way the app talks to the engine. Reads throw on failure; actions never do.

import type { ActionResult } from '@api/types.ts';

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export function toLogin(): void {
  const here = location.pathname + location.search;
  location.href = `/login?next=${encodeURIComponent(here)}`;
}

async function errorText(r: Response): Promise<string> {
  try {
    const body = await r.json();
    if (body && typeof body.error === 'string') return body.error;
  } catch {
    // not JSON
  }
  return `Masna answered ${r.status}.`;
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

/** A manual step: push the prepared version, prepare it again with a note, or mark it done. */
export const taskStep = (task: number, index: number, what: 'approve' | 'redo' | 'done', body: { hash?: string; note?: string }, csrf: string, f: Fetch = fetch) =>
  postAction(`/api/tasks/${task}/steps/${index}/${what}`, body, csrf, f);

/** What a person asks of the agents on a task: each is one request the engine accepts or refuses with its reason. */
export const taskAsk = {
  /** "Ask agent to fix" on the findings with these keys. */
  fix: (task: number, keys: string[], csrf: string, f: Fetch = fetch) => postAction(`/api/tasks/${task}/findings/fix`, { keys }, csrf, f),
  /** "Make a follow-up task" from the findings with these keys. */
  followUp: (task: number, keys: string[], csrf: string, f: Fetch = fetch) => postAction(`/api/tasks/${task}/findings/follow-up`, { keys }, csrf, f),
  /** "Not a problem". */
  dismiss: (task: number, key: string, csrf: string, f: Fetch = fetch) => postAction(`/api/tasks/${task}/findings/dismiss`, { key }, csrf, f),
  /** "Bring back". */
  restore: (task: number, key: string, csrf: string, f: Fetch = fetch) => postAction(`/api/tasks/${task}/findings/restore`, { key }, csrf, f),
  /** "Send back with a note". */
  sendBack: (task: number, note: string, csrf: string, f: Fetch = fetch) => postAction(`/api/tasks/${task}/send-back`, { note }, csrf, f),
  /** "Give the agents a hint". */
  hint: (task: number, note: string, rounds: number, csrf: string, f: Fetch = fetch) => postAction(`/api/tasks/${task}/hint`, { note, rounds }, csrf, f),
  /** "Send a note", or "Stop and redirect". */
  note: (task: number, note: string, stop: boolean, csrf: string, f: Fetch = fetch) => postAction(`/api/tasks/${task}/note`, { note, stop }, csrf, f),
};

/** The sentence to show when an action was refused. */
export const refusalText = (r: ActionResult): string => r.error || 'Masna refused.';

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
    return { ok: false, status: 0, error: `Could not reach Masna: ${(e as Error).message}` };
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
