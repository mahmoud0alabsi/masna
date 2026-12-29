'use client';

import { createContext, useCallback, useEffect, useRef, useState } from 'react';
import type { OrchestrationView, PrListView, TaskRow } from '@api/types.ts';
import { getJson } from '../lib/api';
import { remember } from '../lib/fetched';
import type { InboxSource } from '../lib/inbox';
import { affects, type Scope } from '../lib/live';
import { useLive } from './LiveProvider';

/**
 * Set by the Inbox page while it shows a task beside its list: the list's rows then open their task
 * in that pane (the address stays the Inbox's) instead of going to the task's own page.
 */
export const InboxSelect = createContext<((task: number) => void) | null>(null);

/** Whether the window is wide enough for a list with a page beside it. Null until the browser has said. */
export function useWide(): boolean | null {
  const [wide, setWide] = useState<boolean | null>(null);
  useEffect(() => {
    const m = window.matchMedia('(min-width: 1280px)');
    const on = () => setWide(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

/** The three lists of one project: its tasks, what the engine marked on each, and its judged pull requests. */
async function load(project: string): Promise<InboxSource> {
  const base = `/api/projects/${encodeURIComponent(project)}`;
  const [tasks, view, prs] = await Promise.all([
    getJson<TaskRow[]>(`${base}/tasks`),
    getJson<OrchestrationView>(`${base}/orchestration`),
    // Risk and the reason a pull request waits come from this list; the Inbox still works without it.
    getJson<PrListView>(`${base}/prs?filter=all`).catch(() => null),
  ]);
  return { project, tasks, view, ...(prs ? { prs: prs.rows } : {}) };
}

/** The lists last shown for a set of projects, so the page shows them at once when opened again. */
const kept = new Map<string, InboxSource[]>();

/**
 * The lists behind the Inbox and the Tasks table for the given projects: three requests a project,
 * none per row. Refetched when a live event concerns one of them.
 */
export function useInbox(projects: string[] | null): { sources: InboxSource[] | null; error: string | null } {
  const { hub } = useLive();
  const key = projects ? JSON.stringify(projects) : null;
  const [stored, setStored] = useState<{ key: string | null; sources: InboxSource[] | null; error: string | null }>({ key: null, sources: null, error: null });
  const seq = useRef(0);

  const reload = useCallback((): void => {
    if (key === null) return;
    const mine = ++seq.current;
    Promise.all((JSON.parse(key) as string[]).map(load)).then(
      (sources) => {
        remember(kept, key, sources, 12);
        if (mine === seq.current) setStored({ key, sources, error: null });
      },
      (e: Error) => {
        // A failed refetch keeps the rows already shown, with the error beside them.
        if (mine === seq.current) setStored((s) => ({ key, sources: s.key === key ? s.sources : null, error: e.message }));
      },
    );
  }, [key]);

  useEffect(() => reload(), [reload]);

  useEffect(() => {
    if (!hub || key === null) return;
    const ids = JSON.parse(key) as string[];
    const scopes: Scope[] = ids.map((project) => ({ project, runs: true, jobs: true }));
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = hub.subscribe((m) => {
      if (m !== 'reconnected' && !scopes.some((s) => affects(m, s))) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(reload, 250);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [hub, key, reload]);

  return stored.key === key ? { sources: stored.sources, error: stored.error } : { sources: (key && kept.get(key)) || null, error: null };
}
