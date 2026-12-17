'use client';

import { useEffect, useRef } from 'react';

/**
 * Once `ready`, scrolls to the element the URL's #hash names and focuses it, so links such as
 * "Edit" on the Pipeline tab land on the field. Runs once per page load (the page renders after its data).
 */
export function useHashTarget(ready: boolean) {
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    const id = decodeURIComponent(location.hash.slice(1));
    if (!id) return;
    // The target may render a tick after the data (e.g. a section that fetches its own).
    const t = setTimeout(() => {
      const el = document.getElementById(id);
      if (!el) return;
      done.current = true;
      el.scrollIntoView({ block: 'center' });
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) el.focus({ preventScroll: true });
    }, 300);
    return () => clearTimeout(t);
  }, [ready]);
}
