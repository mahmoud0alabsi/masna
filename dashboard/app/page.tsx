'use client';

import { useEffect, useState } from 'react';
import type { ProjectSummary, SessionView } from '@api/types.ts';

// Placeholder until plan 2 builds the orchestration space.
export default function Home() {
  const [session, setSession] = useState<SessionView | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([fetch('/api/session'), fetch('/api/projects')])
      .then(async ([s, p]) => {
        if (!s.ok || !p.ok) throw new Error(`the engine answered ${s.status}/${p.status}`);
        setSession(await s.json());
        setProjects(await p.json());
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 32 }}>
      <h1>New dashboard — in progress</h1>
      {error && <p role="alert">Could not load: {error}</p>}
      {session && <p>Signed in as {session.actor ?? 'anyone on this machine'} ({session.deployment}).</p>}
      {projects && (
        <ul>
          {projects.map((p) => (
            <li key={p.id}>{p.id}</li>
          ))}
        </ul>
      )}
    </main>
  );
}
