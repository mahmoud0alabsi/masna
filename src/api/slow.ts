// Names each slow dashboard request and how much of it went to GitHub, so the next slow page shows its cause.

import type http from 'node:http';
import { githubUse } from '../hosts/request.ts';

export const SLOW_MS = 500;

export function watchSlow<T>(req: http.IncomingMessage, res: http.ServerResponse, handle: () => T, log: (line: string) => void = console.log, now: () => number = () => performance.now()): T {
  const path = (req.url ?? '/').split('?')[0];
  // The event stream stays open for as long as the page does.
  if (!path.startsWith('/api/') || path === '/api/events') return handle();
  const use = { calls: 0, ms: 0 };
  const started = now();
  res.on('finish', () => {
    const ms = now() - started;
    if (ms < SLOW_MS) return;
    // Calls made side by side add up to more than the time the request took.
    const github = use.calls ? ` (GitHub: ${use.calls} request${use.calls === 1 ? '' : 's'}, ${(use.ms / 1000).toFixed(1)}s in all)` : '';
    log(`slow: ${req.method} ${path} ${(ms / 1000).toFixed(1)}s${github}`);
  });
  return githubUse.run(use, handle);
}
