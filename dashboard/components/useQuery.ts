'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

/** Sent on the window when a value is set here, so every reader of the address follows (the page sets, the header reads). */
const CHANGED = 'masna:query';

/** One query-string value, kept in the URL so reload and shared links keep it (e.g. ?filter=all). */
export function useQueryParam(name: string, fallback: string): [string, (v: string) => void] {
  const pathname = usePathname();
  const [value, setValue] = useState(fallback);
  useEffect(() => {
    const read = () => setValue(new URLSearchParams(location.search).get(name) ?? fallback);
    read();
    window.addEventListener('popstate', read);
    window.addEventListener(CHANGED, read);
    return () => {
      window.removeEventListener('popstate', read);
      window.removeEventListener(CHANGED, read);
    };
  }, [name, fallback, pathname]);
  const set = useCallback(
    (v: string) => {
      const q = new URLSearchParams(location.search);
      if (v === fallback) q.delete(name);
      else q.set(name, v);
      const s = q.toString();
      history.replaceState(history.state, '', `${location.pathname}${s ? `?${s}` : ''}${location.hash}`);
      setValue(v);
      window.dispatchEvent(new Event(CHANGED));
    },
    [name, fallback],
  );
  return [value, set];
}
