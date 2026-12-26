'use client';

// /tasks and /tasks/new from before tasks moved into each project.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { tasksTarget } from '../../lib/tasksMoved';
import { useProjects } from '../LiveProvider';
import { State } from '../State';
import { NewTask } from './NewTask';

export function TasksMoved({ kind }: { kind: 'tasks' | 'newTask' }) {
  const projects = useProjects();
  const router = useRouter();
  const target = projects ? tasksTarget(kind, projects) : null;
  useEffect(() => {
    if (target) router.replace(target);
  }, [target, router]);

  if (!projects || target) return <State kind="loading" layout="lines" />;
  // Several projects: a new task still needs one picked, which the form does.
  if (kind === 'newTask' && projects.length > 1) return <NewTask />;

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Tasks</h1>
        <p className="mt-1 text-dim">Tasks now live inside each project. Pick the project whose tasks you want.</p>
      </div>
      {projects.length === 0 ? (
        <p className="rounded-xl border border-line bg-panel px-5 py-6 text-dim">
          There are no projects yet. Add one in{' '}
          <Link href="/settings#projects" className="underline underline-offset-2">
            the settings for this computer
          </Link>
          .
        </p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
          {projects.map((p) => (
            <li key={p.id}>
              <Link href={`/p/${encodeURIComponent(p.id)}/tasks`} className="flex items-baseline justify-between gap-3 px-5 py-3 hover:bg-sunk">
                <span className="font-medium">{p.id}</span>
                <span className="code text-xs text-dim">{p.repo}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
