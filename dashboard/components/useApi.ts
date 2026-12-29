'use client';

import type { LiveEvent } from '@api/types.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getJson } from '../lib/api';
import { fetchedFor, remember, type Fetched } from '../lib/fetched';
import { affects, movesTask, type Scope } from '../lib/live';
import { useLive } from './LiveProvider';

/** The latest answer of each path, for this browser tab: the last few dozen. */
const kept = new Map<string, unknown>();
const KEPT = 80;

/**
 * Fetches `path` and refetches when a live event concerns `scope` (debounced) or the stream reconnects.
 * A path opened before shows its last answer at once while it is fetched again. `keep: false` is for
 * what a person edits or watches run, where an old answer would mislead.
 */
export function useApi<T>(path: string | null, scope: Scope, { keep = true }: { keep?: boolean } = {}) {
  const { hub } = useLive();
  const [stored, setStored] = useState<Fetched<T>>({ path: null, data: null, error: null });
  const scopeKey = JSON.stringify(scope);
  const seq = useRef(0);
  // The path whose task moved on, and the news, while its new answer is still on its way.
  const [behind, setBehind] = useState<{ path: string; event: string } | null>(null);

  /** Refetches; the promise settles once the new data (or the error) is in place. */
  const reload = useCallback((): Promise<void> => {
    if (!path) return Promise.resolve();
    const mine = ++seq.current;
    return getJson<T>(path).then(
      (d) => {
        if (keep) remember(kept, path, d, KEPT);
        if (mine !== seq.current) return;
        setBehind(null);
        setStored({ path, data: d, error: null });
      },
      (e: Error) => {
        if (mine !== seq.current) return;
        setBehind(null);
        // A failed refetch keeps the data already shown for this path, with the error beside it.
        setStored((s) => ({ path, data: s.path === path ? s.data : null, error: e.message }));
      },
    );
  }, [path, keep]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!hub || !path) return;
    const s: Scope = JSON.parse(scopeKey);
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Kept across the debounce: a later event of another kind must not drop it.
    let moved: string | null = null;
    const off = hub.subscribe((m) => {
      if (m !== 'reconnected' && !affects(m, s)) return;
      if (timer) clearTimeout(timer);
      if (movesTask(m)) moved = (m as LiveEvent).type;
      timer = setTimeout(() => {
        if (moved) setBehind({ path, event: moved });
        moved = null;
        void reload();
      }, 250);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [hub, path, scopeKey, reload]);

  return { ...fetchedFor(stored, path, keep && path ? ((kept.get(path) as T | undefined) ?? null) : null), updating: behind && behind.path === path ? behind.event : null, reload };
}
