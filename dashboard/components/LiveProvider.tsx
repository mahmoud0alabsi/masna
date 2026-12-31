'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ProjectSummary, SessionView } from '@api/types.ts';
import { getJson } from '../lib/api';
import { coalesce } from '../lib/coalesce';
import { installExample } from '../lib/exampleMode';
import { LiveHub, type LiveMessage } from '../lib/live';

interface Live {
  hub: LiveHub | null;
  session: SessionView | null;
  reloadSession(): void;
  projects: ProjectSummary[] | null;
  projectsError: string | null;
}

const Ctx = createContext<Live>({ hub: null, session: null, reloadSession: () => {}, projects: null, projectsError: null });

// Before any page asks for anything: while the example is on, it answers instead of Masna.
installExample();

/** One live stream for the whole app, plus the two things every page needs: the session and the project list. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const [hub, setHub] = useState<LiveHub | null>(null);
  const [session, setSession] = useState<SessionView | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [projectsError, setProjectsError] = useState<string | null>(null);

  const reloadSession = useCallback(() => {
    getJson<SessionView>('/api/session').then(setSession, () => {});
  }, []);
  // One request in flight at a time: a burst of live events folds into one trailing reload.
  const reloadProjects = useMemo(
    () =>
      coalesce(() =>
        getJson<ProjectSummary[]>('/api/projects').then(
      (p) => {
        setProjects(p);
        setProjectsError(null);
      },
      (e: Error) => setProjectsError(e.message),
        ),
      ),
    [],
  );

  useEffect(() => {
    // The login page has no session to stream with.
    if (location.pathname.endsWith('/login')) return;
    reloadSession();
    reloadProjects();
    const h = new LiveHub((url) => new EventSource(url));
    h.start('/api/events');
    const off = h.subscribe((m: LiveMessage) => {
      if (m === 'reconnected') reloadSession();
      if (m === 'reconnected' || (m.type !== 'runs' && m.type !== 'jobs' && m.type !== 'setup' && m.type !== 'github')) reloadProjects();
    });
    setHub(h);
    // A poll that changes nothing sends no live event; refresh anyway so check times stay true.
    const tick = setInterval(reloadProjects, 60_000);
    return () => {
      off();
      h.stop();
      clearInterval(tick);
    };
  }, [reloadSession, reloadProjects]);

  const value = useMemo(() => ({ hub, session, reloadSession, projects, projectsError }), [hub, session, reloadSession, projects, projectsError]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useLive = () => useContext(Ctx);
export const useSession = () => {
  const { session, reloadSession } = useContext(Ctx);
  return { session, reload: reloadSession };
};
export const useProjects = () => useContext(Ctx).projects;
