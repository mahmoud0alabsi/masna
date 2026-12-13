'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CanvasItem, OrchestrationView } from '@api/types.ts';
import type { StripKey } from '../../lib/layout';
import { Canvas } from '../Canvas';
import { Rail } from '../Rail';
import { StageList } from '../StageList';
import { State } from '../State';
import { Strip } from '../Strip';
import { useApi } from '../useApi';
import { useIsPhone } from '../useNow';
import { useRoute } from '../useRoute';

const SELECTION = /^#((?:task|pr|watch):\d+)$/;

/** The selection lives in the URL hash (#task:3, #pr:41) so reload and back keep it.
 *  It is read again when the project changes: one project's #task:3 is not another's. */
function useHashSelection(project: string | null): [string | null, (id: string | null) => void] {
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setSel(SELECTION.exec(location.hash)?.[1] ?? null);
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, [project]);
  const set = useCallback((id: string | null) => {
    setSel(id);
    history.replaceState(history.state, '', id ? `#${id}` : location.pathname + location.search);
  }, []);
  return [sel, set];
}

function BottomSheet({ onClose, children }: { onClose(): void; children: React.ReactNode }) {
  const start = useRef<number | null>(null);
  return (
    <div className="fixed inset-0 z-40 flex items-end bg-black/40" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Details"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => (start.current = e.touches[0].clientY)}
        onTouchEnd={(e) => {
          if (start.current !== null && e.changedTouches[0].clientY - start.current > 80) onClose();
          start.current = null;
        }}
        className="max-h-[80vh] w-full overflow-y-auto rounded-t-xl border-t border-line bg-panel px-4 pb-6 pt-2"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" aria-hidden />
        {children}
      </div>
    </div>
  );
}

export function Orchestration() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const { data, error, loading } = useApi<OrchestrationView>(project ? `/api/projects/${encodeURIComponent(project)}/orchestration` : null, {
    project: project ?? undefined,
    runs: true,
    jobs: true,
  });
  const [highlight, setHighlight] = useState<StripKey | null>(null);
  const [selectedId, setSelectedId] = useHashSelection(project);
  const phone = useIsPhone();
  const onSelect = useCallback((item: CanvasItem) => setSelectedId(item.id), [setSelectedId]);
  const close = useCallback(() => setSelectedId(null), [setSelectedId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  if (!route || (loading && !data)) return <State kind="loading" />;
  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return null;

  // A selected box that left the canvas (merged long ago, finished) still opens by its id.
  const selected: CanvasItem | null = selectedId
    ? (data.items.find((i) => i.id === selectedId) ?? {
        id: selectedId,
        kind: selectedId.split(':')[0] as CanvasItem['kind'],
        stage: 'gate',
        signal: 'idle',
        title: selectedId.replace(':', ' #'),
        subtitle: '',
        updatedAt: '',
        ...(selectedId.startsWith('task:') ? { task: Number(selectedId.slice(5)) } : { pr: Number(selectedId.split(':')[1]) }),
      })
    : null;
  const selectById = (id: string) => setSelectedId(id);
  const rail = <Rail view={data} selected={selected} onSelect={selectById} onClose={close} />;

  return (
    <div className="flex flex-col gap-4">
      <Strip strip={data.strip} project={data.project} active={highlight} onToggle={(k) => setHighlight((h) => (h === k ? null : k))} />
      {phone ? (
        <>
          {data.items.length === 0 ? (
            <State kind="empty" text="Nothing in motion. New tasks, PRs being judged and merges being watched show up here." />
          ) : (
            <StageList view={data} highlight={highlight} selectedId={selectedId} onSelect={onSelect} />
          )}
          <div className="rounded-lg border border-line bg-panel p-4">
            <Rail view={data} selected={null} onSelect={selectById} onClose={close} />
          </div>
          {selected && <BottomSheet onClose={close}>{rail}</BottomSheet>}
        </>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          {data.items.length === 0 ? (
            <State kind="empty" text="Nothing in motion. New tasks, PRs being judged and merges being watched show up here." />
          ) : (
            <Canvas view={data} highlight={highlight} selectedId={selectedId} onSelect={onSelect} />
          )}
          <aside aria-label="Control rail" className="max-h-[calc(100vh-11rem)] overflow-y-auto rounded-lg border border-line bg-panel p-4 lg:sticky lg:top-28">
            {rail}
          </aside>
        </div>
      )}
    </div>
  );
}
