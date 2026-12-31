'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SetupReport } from '@api/types.ts';
import { getJson } from '../../../lib/api';
import { inExample } from '../../../lib/exampleMode';
import { useLive } from '../../LiveProvider';

/** Whether the last look found nothing to fix, so `/` need not wait for the checks on the next visit. */
const OK_KEY = 'masna.setup.ok';

// The last answer, kept while the app is open and shared by everything that shows it (the sidebar's
// Get started line, the Inbox's one line, the Get started page): the checks read Docker and GitHub,
// so a page starts from what is known, and one request answers every part of it.
let kept: SetupReport | null = null;
let keptAt = 0;
let flying: { refresh: boolean; answer: Promise<SetupReport> } | null = null;
const watchers = new Set<(r: SetupReport) => void>();

/** How long the sidebar goes on what it knows before asking again; the engine keeps its answer as long. */
const FRESH_MS = 60_000;
/** A part that arrives this soon after an answer takes it instead of asking again. */
const JUST_NOW_MS = 5_000;

/** Asks once however many parts of the page ask together. A refresh never settles for a request that is not one. */
function load(refresh: boolean): Promise<SetupReport> {
  if (flying && (flying.refresh || !refresh)) return flying.answer;
  const answer = getJson<SetupReport>(`/api/setup${refresh ? '?refresh=1' : ''}`)
    .then((r) => {
      kept = r;
      keptAt = Date.now();
      for (const tell of watchers) tell(r);
      return r;
    })
    .finally(() => {
      if (flying?.answer === answer) flying = null;
    });
  flying = { refresh, answer };
  return answer;
}

export interface SetupReportState {
  report: SetupReport | null;
  error: string | null;
  busy: boolean;
  /** What the last visit found, until this one's answer is in: true, or null when not known. */
  remembered: true | null;
  /** Looks again; `refresh` runs the checks now instead of taking the engine's kept answer. */
  check: (refresh: boolean) => Promise<void>;
}

/**
 * The setup checks. `again` changes when setup work ends (a build, a sign-in), which is a reason to
 * look. `quiet`: for a part that is on every page (the sidebar), which asks only when nothing recent is known.
 */
export function useSetupReport(again = '', quiet = false): SetupReportState {
  const [report, setReport] = useState<SetupReport | null>(kept);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [remembered, setRemembered] = useState<true | null>(null);
  const { hub } = useLive();

  const check = useCallback(async (refresh: boolean) => {
    setBusy(true);
    try {
      const r = await load(refresh);
      setReport(r);
      setError(null);
      try {
        if (!inExample()) localStorage.setItem(OK_KEY, r.ok ? '1' : '0');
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

  // What another part of the page learned shows here too.
  useEffect(() => {
    watchers.add(setReport);
    if (kept) setReport(kept);
    return () => void watchers.delete(setReport);
  }, []);

  const first = useRef(true);
  useEffect(() => {
    // On arriving, an answer from a moment ago (another part of this page asked) is the answer.
    // After that, `again` changing means setup work ended, which is always a reason to look.
    const age = first.current && kept ? Date.now() - keptAt : Infinity;
    first.current = false;
    if (age < (quiet ? FRESH_MS : JUST_NOW_MS)) return;
    void check(false);
  }, [check, again, quiet]);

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
