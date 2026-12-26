'use client';

import { useCallback, useEffect, useState } from 'react';
import type { SetupReport } from '@api/types.ts';
import { getJson } from '../../../lib/api';
import { useLive } from '../../LiveProvider';

/** Whether the last look found nothing to fix, so `/` need not wait for the checks on the next visit. */
const OK_KEY = 'masna.setup.ok';

// The last answer, kept while the app is open: the checks read Docker and GitHub, so a page that
// shows them again (the Inbox's one line) starts from what is known and looks again behind it.
let kept: SetupReport | null = null;

export interface SetupReportState {
  report: SetupReport | null;
  error: string | null;
  busy: boolean;
  /** What the last visit found, until this one's answer is in: true, or null when not known. */
  remembered: true | null;
  /** Looks again; `refresh` runs the checks now instead of taking the engine's kept answer. */
  check: (refresh: boolean) => Promise<void>;
}

/** The setup checks. `again` changes when setup work ends (a build, a sign-in), which is a reason to look. */
export function useSetupReport(again = ''): SetupReportState {
  const [report, setReport] = useState<SetupReport | null>(kept);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [remembered, setRemembered] = useState<true | null>(null);
  const { hub } = useLive();

  const check = useCallback(async (refresh: boolean) => {
    setBusy(true);
    try {
      const r = await getJson<SetupReport>(`/api/setup${refresh ? '?refresh=1' : ''}`);
      kept = r;
      setReport(r);
      setError(null);
      try {
        localStorage.setItem(OK_KEY, r.ok ? '1' : '0');
      } catch {
        /* storage blocked: the next visit waits for the checks */
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    try {
      if (localStorage.getItem(OK_KEY) === '1') setRemembered(true);
    } catch {
      /* storage blocked: wait for the checks */
    }
  }, []);

  useEffect(() => void check(false), [check, again]);

  // A key, a project or the GitHub App changed, here or in another tab.
  useEffect(
    () =>
      hub?.subscribe((m) => {
        if (m === 'reconnected' || /^(config|github_app)\./.test(m.type)) void check(false);
      }),
    [hub, check],
  );

  return { report, error, busy, remembered, check };
}
