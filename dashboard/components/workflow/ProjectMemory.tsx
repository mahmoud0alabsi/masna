'use client';

// The repo's shared memory on the Workflow page: how many notes agents get, and the pull request with
// new ones while it waits for you.

import type { MemoryView } from '@api/types.ts';
import { useApi } from '../useApi';

const LINK = 'underline decoration-line underline-offset-2 hover:decoration-ink';

export function ProjectMemory({ project }: { project: string }) {
  const { data } = useApi<MemoryView>(`/api/projects/${encodeURIComponent(project)}/memory`, { project });
  if (!data || !data.on || data.state === 'unknown') return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-sunk px-3.5 py-2.5 text-sm shadow-[inset_0_0_0_1px_var(--line)]">
      <span className="font-medium">Shared memory</span>
      <span className="text-dim">
        {data.state === 'present' ? (
          <>
            Agents get {data.notes === 1 ? '1 note' : `${data.notes} notes`} from <span className="mono">{data.path}</span>.
          </>
        ) : (
          'No notes yet. After a merged task that taught something, Masna proposes them in a pull request.'
        )}
      </span>
      {data.url && (
        <a href={data.url} target="_blank" rel="noreferrer" className={LINK}>
          Open on GitHub
        </a>
      )}
      {data.pr && (
        <a href={data.pr.url} target="_blank" rel="noreferrer" className={`${LINK} text-st-needs`}>
          New notes wait in PR #{data.pr.number}
        </a>
      )}
    </div>
  );
}
