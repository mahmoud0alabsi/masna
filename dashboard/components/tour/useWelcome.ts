'use client';

import { useEffect, useLayoutEffect, useState } from 'react';
import type { LedgerView, Task } from '@api/types.ts';
import { getJson } from '../../lib/api';
import { showsWelcome, welcomeRoute } from '../../lib/example';
import { inExample } from '../../lib/exampleMode';
import type { Route } from '../../lib/route';

const SEEN_KEY = 'masna.welcome.seen';

const markSeen = () => {
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {
    /* storage blocked: it shows again on the next visit */
  }
};

/** `wait` while it is being found out on a page it could cover, `show` for the welcome screen. */
export function useWelcome(route: Route | null): { state: 'wait' | 'show' | 'no'; done: () => void } {
  const [state, setState] = useState<'unknown' | 'checking' | 'show' | 'no'>('unknown');
  const here = welcomeRoute(route);
  // Before the paint, so someone who has seen it never sees a blank page instead.
  useLayoutEffect(() => {
    if (!here || state !== 'unknown') return;
    let seen = true;
    try {
      seen = localStorage.getItem(SEEN_KEY) === '1';
    } catch {
      /* storage blocked: never cover the page */
    }
    setState(seen || inExample() ? 'no' : 'checking');
  }, [here, state]);
  useEffect(() => {
    if (state !== 'checking') return;
    // What cannot be read counts as work: never cover the page of someone who may have some.
    void Promise.all([getJson<Task[]>('/api/tasks'), getJson<LedgerView>('/api/ledger')]).then(
      ([tasks, ledger]) => {
        const hasWork = tasks.length > 0 || ledger.events.some((e) => e.project !== null && /^(decision|task)\b/.test(e.type));
        if (hasWork) markSeen();
        setState(showsWelcome({ seen: false, hasWork }) ? 'show' : 'no');
      },
      () => setState('no'),
    );
  }, [state]);
  return {
    state: !here || state === 'no' || state === 'unknown' ? 'no' : state === 'checking' ? 'wait' : 'show',
    done: () => {
      markSeen();
      setState('no');
    },
  };
}
