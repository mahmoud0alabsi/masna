'use client';

import { useCallback, useState } from 'react';
import type { CanvasItem, OrchestrationView } from '@api/types.ts';
import type { StripKey } from '../../lib/layout';
import { Canvas } from '../Canvas';
import { State } from '../State';
import { Strip } from '../Strip';
import { useApi } from '../useApi';
import { useRoute } from '../useRoute';

export function Orchestration() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const { data, error, loading } = useApi<OrchestrationView>(project ? `/api/projects/${encodeURIComponent(project)}/orchestration` : null, {
    project: project ?? undefined,
    runs: true,
    jobs: true,
  });
  const [highlight, setHighlight] = useState<StripKey | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const onSelect = useCallback((item: CanvasItem) => setSelected((s) => (s === item.id ? null : item.id)), []);

  if (!route || (loading && !data)) return <State kind="loading" />;
  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return null;

  return (
    <div className="flex flex-col gap-4">
      <Strip strip={data.strip} project={data.project} active={highlight} onToggle={(k) => setHighlight((h) => (h === k ? null : k))} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        {data.items.length === 0 ? (
          <State kind="empty" text="Nothing in motion. New tasks, PRs being judged and merges being watched show up here." />
        ) : (
          <Canvas view={data} highlight={highlight} selectedId={selected} onSelect={onSelect} />
        )}
        <aside aria-label="Control rail" className="rounded-lg border border-line bg-panel p-4 text-sm text-dim">
          {/* Task 5 fills the rail. */}
          {data.agents.length} agent{data.agents.length === 1 ? '' : 's'} at work · {data.feed.length} recent events
        </aside>
      </div>
    </div>
  );
}
