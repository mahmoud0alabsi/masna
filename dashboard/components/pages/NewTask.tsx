'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { postAction } from '../../lib/api';
import { useProjects, useSession } from '../LiveProvider';
import { State } from '../State';
import { useRoute } from '../useRoute';

const FIELD = 'rounded-md border border-line bg-bg px-3 py-2 text-sm';

export function NewTask() {
  const route = useRoute();
  const router = useRouter();
  const projects = useProjects();
  const { session } = useSession();
  const pipeline = (projects ?? []).filter((p) => p.pipeline);
  const routeProject = route?.kind === 'newTask' ? route.project : undefined;
  const [project, setProject] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (project || !pipeline.length) return;
    const wanted = routeProject ?? new URLSearchParams(location.search).get('project') ?? '';
    setProject(pipeline.some((p) => p.id === wanted) ? wanted : pipeline[0].id);
  }, [pipeline, project, routeProject]);

  if (!route || !projects) return <State kind="loading" />;
  if (!session?.can.tasks) return <State kind="empty" text="You can read tasks here, but writing them is not open to you." />;
  if (!pipeline.length) {
    return (
      <div className="mx-auto flex max-w-2xl flex-col gap-3">
        <h1 className="text-lg font-semibold">New task</h1>
        <p className="text-sm">No project has the pipeline on, so the factory has nowhere to build a task. Turn it on for a project:</p>
        <pre className="overflow-x-auto rounded-md border border-line bg-panel p-3 font-mono text-xs">factory project set &lt;id&gt; --pipeline on --push-token-env NAME</pre>
        <p className="text-xs text-dim">NAME is the env var that holds a token allowed to push branches. Then run factory agent build-image and factory doctor.</p>
      </div>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setErr(null);
    const r = await postAction('/api/tasks', { project, title, body }, session.csrf);
    setBusy(false);
    if (r.ok && r.id) router.push(`/p/${encodeURIComponent(project)}/tasks/${r.id}`);
    else setErr(r.error ?? 'The factory refused.');
  };

  return (
    <form onSubmit={submit} className="mx-auto flex max-w-2xl flex-col gap-4">
      <nav aria-label="Breadcrumb" className="text-xs text-dim">
        <Link href={routeProject ? `/p/${encodeURIComponent(routeProject)}/tasks` : '/tasks'} className="hover:text-ink">
          Tasks
        </Link>{' '}
        / New
      </nav>
      <h1 className="text-lg font-semibold">New task</h1>
      <p className="text-sm text-dim">The factory writes a plan for it, waits for a person to approve the plan, then builds it and opens a PR.</p>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Project
        <select value={project} onChange={(e) => setProject(e.target.value)} className={FIELD}>
          {pipeline.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id} ({p.repo})
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} className={FIELD} placeholder="What should change, in one line" />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Details <span className="font-normal text-dim">What it is for, what done looks like, anything to avoid.</span>
        <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={20000} rows={10} className={FIELD} />
      </label>
      {err && (
        <p role="alert" className="text-sm text-coral">
          {err}
        </p>
      )}
      <button type="submit" disabled={busy || !title.trim()} className="self-start rounded-md bg-teal px-4 py-2 text-sm font-medium text-bg hover:opacity-90 disabled:opacity-50">
        {busy ? 'Creating…' : 'Create task'}
      </button>
    </form>
  );
}
