'use client';

// The repo's MASNA.md on the Workflow page: whether it is there, and a button that writes a first one
// as an ordinary task (you approve its plan, then review its pull request).

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { RulesView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { useSession } from '../LiveProvider';
import { useApi } from '../useApi';

const LINK = 'underline decoration-line underline-offset-2 hover:decoration-ink';

export function ProjectRules({ project }: { project: string }) {
  const router = useRouter();
  const { session } = useSession();
  const { data } = useApi<RulesView>(`/api/projects/${encodeURIComponent(project)}/rules`, { project });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!data || data.state === 'unknown') return null;

  const write = async () => {
    setBusy(true);
    setErr(null);
    const r = await postAction('/api/tasks', { project, ...data.draft }, session!.csrf);
    setBusy(false);
    if (r.ok && r.id) router.push(`/p/${encodeURIComponent(project)}/tasks/${r.id}`);
    else setErr(r.error ?? 'Masna could not create the task.');
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-sunk px-3.5 py-2.5 text-sm shadow-[inset_0_0_0_1px_var(--line)]">
      <span className="font-medium">Project rules</span>
      {data.state === 'present' ? (
        <>
          <span className="text-dim">
            Agents follow <span className="mono">{data.path}</span>
            {data.reviewed ? ' and the reviewer checks each change against it.' : '. Agent review is off, so nothing checks changes against it.'}
          </span>
          {data.tooLong && <span className="text-st-needs">It is too long: agents only get the first part.</span>}
          {data.url && (
            <a href={data.url} target="_blank" rel="noreferrer" className={LINK}>
              Open on GitHub
            </a>
          )}
        </>
      ) : data.task ? (
        <Link href={`/p/${encodeURIComponent(project)}/tasks/${data.task.id}`} className={LINK}>
          Task #{data.task.id} is writing {data.path}
        </Link>
      ) : (
        <>
          <span className="text-dim">
            {data.cannotDraft ?? (
              <>
                No <span className="mono">{data.path}</span> yet. Masna can draft one: you approve the plan, then review the PR.
              </>
            )}
          </span>
          {!data.cannotDraft && session?.can.tasks && (
            <button type="button" onClick={write} disabled={busy} className="h-8 rounded-md border border-line px-3 text-sm font-medium hover:bg-raise disabled:opacity-50">
              {busy ? 'Creating…' : 'Draft it'}
            </button>
          )}
        </>
      )}
      {err && (
        <span role="alert" className="text-st-stuck">
          {err}
        </span>
      )}
    </div>
  );
}
