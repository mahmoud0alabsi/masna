'use client';

// A project's Rules: the merge policy, which says what needs you, and MASNA.md, which agents
// follow. Both are read from the default branch and changed through a pull request. The open file
// is kept in the address as ?file=rules.

import { useEffect, useState } from 'react';
import type { RepoFileId } from '@api/types.ts';
import { State } from '../State';
import { useRoute } from '../useRoute';
import { FilePane } from '../rules/FilePane';

const FILES: { id: RepoFileId; label: string; name: string }[] = [
  { id: 'policy', label: 'Merge policy', name: 'policy.yml' },
  { id: 'rules', label: 'Agent rules', name: 'MASNA.md' },
];

export function Rules() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const [file, setFile] = useState<RepoFileId | null>(null);
  // A file is read from GitHub the first time it is opened, then stays, with what is being edited.
  const [opened, setOpened] = useState<RepoFileId[]>([]);
  const show = (id: RepoFileId) => {
    setFile(id);
    setOpened((o) => (o.includes(id) ? o : [...o, id]));
  };
  useEffect(() => show(new URLSearchParams(location.search).get('file') === 'rules' ? 'rules' : 'policy'), []);
  if (!project || !file) return <State kind="loading" text="Loading the rules…" layout="settings" />;

  const tabs = (
    <div role="group" aria-label="File" className="flex flex-wrap gap-1">
      {FILES.map((f) => (
        <button
          key={f.id}
          type="button"
          aria-pressed={file === f.id}
          onClick={() => {
            show(f.id);
            history.replaceState(null, '', `${location.pathname}${f.id === 'rules' ? '?file=rules' : ''}`);
          }}
          className={`rounded-md px-3 py-1.5 text-[13px] font-medium ${file === f.id ? 'bg-sunk text-ink ring-1 ring-line-2' : 'text-dim hover:text-ink'}`}
        >
          {f.label} <span className="mono ml-1.5 text-[11px] text-faint">{f.name}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="mx-auto flex w-full max-w-[1000px] flex-col gap-4">
      <h1 className="sr-only">Rules of {project}</h1>
      {opened.map((id) => (
        <div key={`${project}:${id}`} className={file === id ? 'flex flex-col gap-4' : 'hidden'}>
          <FilePane project={project} file={id} tabs={tabs} />
        </div>
      ))}
    </div>
  );
}
