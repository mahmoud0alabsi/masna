'use client';

// The repo's shared memory, inside "Rules agents follow" on the Workflow page: how many notes
// agents get, and the pull request with new ones while it waits for you.

import type { MemoryView } from '@api/types.ts';
import { useApi } from '../useApi';

const LINK = 'text-masna underline underline-offset-2';

export function ProjectMemory({ project }: { project: string }) {
  const { data } = useApi<MemoryView>(`/api/projects/${encodeURIComponent(project)}/memory`, { project });
  if (!data || !data.on || data.state === 'unknown') return null;
  return (
    <p className="border-t border-line pt-2 text-[12.5px] text-dim">
      <span className="font-medium text-ink">Shared memory.</span>{' '}
      {data.state === 'present' ? (
        <>
          Agents also get {data.notes === 1 ? '1 note' : `${data.notes} notes`} from{' '}
          {data.url ? (
            <a href={data.url} target="_blank" rel="noreferrer" className={LINK}>
              {data.path}
            </a>
          ) : (
            <span className="mono">{data.path}</span>
          )}
          .
        </>
      ) : (
        'No notes yet. After a merged task that taught something, Masna proposes them in a pull request.'
      )}
      {data.pr && (
        <>
          {' '}
          <a href={data.pr.url} target="_blank" rel="noreferrer" className={`${LINK} text-you`}>
            New notes wait in PR #{data.pr.number}
          </a>
        </>
      )}
    </p>
  );
}
