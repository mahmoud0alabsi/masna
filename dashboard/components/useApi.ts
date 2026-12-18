'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getJson } from '../lib/api';
import { fetchedFor, type Fetched } from '../lib/fetched';
import { affects, type Scope } from '../lib/live';
import { useLive } from './LiveProvider';

/** Fetches `path` and refetches when a live event concerns `scope` (debounced) or the stream reconnects. */
export function useApi<T>(path: string | null, scope: Scope) {
  const { hub } = useLive();
  const [stored, setStored] = useState<Fetched<T>>({ path: null, data: null, error: null });
  const scopeKey = JSON.stringify(scope);
  const seq = useRef(0);

  /** Refetches; the promise settles once the new data (or the error) is in place. */
  const reload = useCallback((): Promise<void> => {
    if (!path) return Promise.resolve();
    const mine = ++seq.current;
    return getJson<T>(path).then(
      (d) => {
        if (mine !== seq.current) return;
        setStored({ path, data: d, error: null });
      },
      (e: Error) => {
        if (mine !== seq.current) return;
        // A failed refetch keeps the data already shown for this path, with the error beside it.
        setStored((s) => ({ path, data: s.path === path ? s.data : null, error: e.message }));
      },
    );
  }, [path]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!hub || !path) return;
    const s: Scope = JSON.parse(scopeKey);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = hub.subscribe((m) => {
      if (m !== 'reconnected' && !affects(m, s)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void reload(), 250);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [hub, path, scopeKey, reload]);

  return { ...fetchedFor(stored, path), reload };
}
