'use client';

// The repo's shared memory, inside "Rules agents follow" on the Workflow page: how many notes
// agents get, and the pull request with new ones while it waits for you.

import type { MemoryView } from '@api/types.ts';
import { useApi } from '../useApi';
import { MemoryNotes } from './MemoryNotes';

const LINK = 'text-masna underline underline-offset-2';

export function ProjectMemory({ project }: { project: string }) {
  const { data } = useApi<MemoryView>(`/api/projects/${encodeURIComponent(project)}/memory`, { project });
  if (!data || !data.on || data.state === 'unknown') return null;
  return (
    <>
    <p className="border-t border-line pt-2 text-[12.5px] text-dim">
      <span className="font-medium text-ink">Shared memory.</span>{' '}
      {data.state === 'present' ? (
        <>
          Agents also get {data.notes === 1 ? '1 note' : `${data.notes} notes`}.
          {data.url && (
            <>
              {' '}
              The repository’s own are in{' '}
              <a href={data.url} target="_blank" rel="noreferrer" className={LINK}>
                {data.path}
              </a>
              .
            </>
          )}
        </>
      ) : (
        `No notes yet. After a merged task that taught something, Masna ${data.byPr ? 'proposes them in a pull request' : 'adds them'}.`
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
    <MemoryNotes project={project} />
    </>
  );
}
