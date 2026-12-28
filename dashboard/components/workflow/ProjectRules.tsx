'use client';

// "Rules agents follow" on the Workflow page: the repo's MASNA.md (whether it is there, and a
// button that writes a first one as an ordinary task: you approve its plan, then review its pull
// request), and under it the shared memory agents get.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { RulesView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { rulesPageHref } from '../../lib/route';
import { useSession } from '../LiveProvider';
import { Button } from '../ui/button';
import { useApi } from '../useApi';
import { ProjectMemory } from './ProjectMemory';

const LINK = 'text-masna underline underline-offset-2';

export function ProjectRules({ project }: { project: string }) {
  const router = useRouter();
  const { session } = useSession();
  const { data } = useApi<RulesView>(`/api/projects/${encodeURIComponent(project)}/rules`, { project });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!data) return null;

  const write = async () => {
    setBusy(true);
    setErr(null);
    const r = await postAction('/api/tasks', { project, ...data.draft }, session!.csrf);
    setBusy(false);
    if (r.ok && r.id) router.push(`/p/${encodeURIComponent(project)}/tasks/${r.num ?? r.id}`);
    else setErr(r.error ?? 'Masna could not create the task.');
  };

  return (
    <section aria-labelledby="wf-rules-h" className="flex flex-col gap-2 rounded-xl bg-sunk px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--line)]">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="wf-rules-h" className="text-[13px] font-[550]">
          Rules agents follow
        </h2>
        <Link href={rulesPageHref(project, 'rules')} className={`${LINK} text-[13px]`}>
          {data.state === 'present' ? `Open ${data.path}` : data.state === 'none' ? `Write ${data.path}` : data.path}
        </Link>
      </div>
      <p className="text-[13px]">
        {data.state === 'present' ? (
          <>
            Agents read it before every step
            {data.reviewed ? ', and reviewers check the change against it.' : '. Agent review is off, so nothing checks changes against it.'}
            {data.tooLong && <span className="text-you"> It is too long: agents only get the first part.</span>}
          </>
        ) : data.state === 'unknown' ? (
          <span className="text-dim">Masna could not check GitHub for this file just now.</span>
        ) : data.task ? (
          <Link href={`/p/${encodeURIComponent(project)}/tasks/${data.task.num}`} className={LINK}>
            Task #{data.task.num} is writing it
          </Link>
        ) : (
          <span className="text-dim">{data.cannotDraft ?? 'Not there yet. Masna can draft one: you approve the plan, then review the pull request.'}</span>
        )}
      </p>
      {data.state === 'none' && !data.task && !data.cannotDraft && session?.can.tasks && (
        <Button variant="outline" size="sm" onClick={write} disabled={busy} className="self-start">
          {busy ? 'Creating…' : 'Draft it'}
        </Button>
      )}
      {err && (
        <p role="alert" className="text-[13px] text-bad">
          {err}
        </p>
      )}
      <ProjectMemory project={project} />
    </section>
  );
}
