// Every request to GitHub goes through here: none waits for ever, and each one is counted for the
// dashboard request that made it (api/slow.ts).

import { AsyncLocalStorage } from 'node:async_hooks';

export interface GitHubUse {
  calls: number;
  ms: number;
}

export const githubUse = new AsyncLocalStorage<GitHubUse>();

const READ_LIMIT_MS = 30_000;
/** A write that is cut off may still have happened, so it is given longer. */
const WRITE_LIMIT_MS = 90_000;

export async function githubFetch(fetchFn: typeof fetch, url: string, init: RequestInit = {}): Promise<Response> {
  const limit = !init.method || init.method === 'GET' ? READ_LIMIT_MS : WRITE_LIMIT_MS;
  const started = performance.now();
  try {
    return await fetchFn(url, { signal: AbortSignal.timeout(limit), ...init });
  } finally {
    const use = githubUse.getStore();
    if (use) {
      use.calls++;
      use.ms += performance.now() - started;
    }
  }
}
