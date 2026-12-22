'use client';

import { useEffect, useMemo, useState } from 'react';
import type { RunFeed } from '@api/types.ts';
import { getJson } from '../../lib/api';
import { createFeedStore, foldRun, type FeedState } from '../../lib/watch';

const store = createFeedStore(
  (url) => getJson<RunFeed>(url),
  (fn, ms) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
);

/** Follows one run while something shows it. Null ids follow nothing. */
export function useRunFeed(task: number | null, run: number | null) {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!task || !run) return;
    return store.watch(task, run, () => bump((n) => n + 1));
  }, [task, run]);
  const state: FeedState | null = task && run ? store.get(task, run) : null;
  const events = state?.events;
  const folded = useMemo(() => foldRun(events ?? []), [events]);
  return { feed: state?.feed ?? null, error: state?.error ?? null, run: folded };
}
