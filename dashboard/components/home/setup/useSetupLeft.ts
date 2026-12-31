'use client';

import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { inExample } from '../../../lib/exampleMode';
import { SETUP_HIDDEN_KEY } from '../../../lib/nav';
import { readSetupLeft, setupLeft, type SetupLeft } from '../../../lib/setup';
import { useSetupReport } from './useSetupReport';

/** What was left on the last look, so the sidebar's item is there from the first paint of the next visit. */
const LEFT_KEY = 'masna.setup.left';
/** Told to every part of this page when Get started is hidden from the sidebar or shown again. */
const HIDDEN_EVENT = 'masna:setup-hidden';

const stored = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

/**
 * How many setup steps are left, for the sidebar's Get started item and the page's control that
 * hides it. It reads the checks the pages already ask for (it asks itself only when none is
 * recent), and until they answer it goes on what the last visit found.
 */
export function useSetupLeft(): { left: SetupLeft | null; hidden: string | null; hide: () => void; show: () => void } {
  const { report } = useSetupReport('', true);
  const [remembered, setRemembered] = useState<SetupLeft | null>(null);
  const [hidden, setHidden] = useState<string | null>(null);
  // Before the first paint, so the item does not push the other pages down a moment later.
  useLayoutEffect(() => {
    setRemembered(readSetupLeft(stored(LEFT_KEY)));
    setHidden(stored(SETUP_HIDDEN_KEY));
    const sync = () => setHidden(stored(SETUP_HIDDEN_KEY));
    window.addEventListener(HIDDEN_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(HIDDEN_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  const left = setupLeft(report) ?? remembered;
  const known = report ? JSON.stringify(setupLeft(report)) : null;
  useEffect(() => {
    if (!known || inExample()) return;
    try {
      localStorage.setItem(LEFT_KEY, known);
    } catch {
      /* storage blocked: the next visit waits for the checks */
    }
  }, [known]);

  const set = useCallback((sig: string | null) => {
    try {
      if (sig === null) localStorage.removeItem(SETUP_HIDDEN_KEY);
      else localStorage.setItem(SETUP_HIDDEN_KEY, sig);
    } catch {
      /* storage blocked: hidden for this visit only */
    }
    setHidden(sig);
    window.dispatchEvent(new Event(HIDDEN_EVENT));
  }, []);
  const sig = left?.sig ?? '';
  const hide = useCallback(() => set(sig), [set, sig]);
  const show = useCallback(() => set(null), [set]);
  return { left, hidden, hide, show };
}
