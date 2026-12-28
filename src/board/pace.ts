// How soon to check a GitHub board again. The token's hourly request limit is shared with
// whatever else its owner runs, so the checks back off as it runs low.

import type { RateLimit } from './client.ts';

export const BOARD_CHECK_MS = 15_000;
/** The longest wait: the limit is looked at again even when its reset is far away. */
const LONGEST_MS = 15 * 60_000;

export function boardWaitMs(limit: RateLimit | null, everyMs: number, now: number): number {
  if (!limit || limit.resetAt <= now) return everyMs;
  const left = limit.remaining / Math.max(1, limit.limit);
  if (left < 0.05) return Math.max(everyMs, Math.min(limit.resetAt - now, LONGEST_MS));
  return left < 0.2 ? Math.max(everyMs, 60_000) : everyMs;
}
