'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { PipelineView } from '@api/types.ts';
import { workflowChips } from '../../lib/tasks';
import { TONE } from '../workflow/StepNodeCard';
import { useApi } from '../useApi';
import { postAction } from '../../lib/api';
import { useProjects, useSession } from '../LiveProvider';
import { State } from '../State';
import { Select } from '../ui/select';

const FIELD = 'rounded-md border border-line-2 bg-sunk px-3 py-2 text-sm';
/** A menu in this form: as tall as the fields above it, on their background, in their type size. */
const MENU = 'h-[38px] w-full bg-sunk px-3 text-sm font-normal';

/** The steps a task in this project will go through, coloured by who does each one. */
function WorkflowPath({ project, testFirst, plan }: { project: string; testFirst: string; plan: string }) {
  const { data } = useApi<PipelineView>(`/api/projects/${encodeURIComponent(project)}/pipeline`, { project });
  if (!data) return null;
  const chips = workflowChips(data.stages, testFirst, plan || data.workflow?.settings.planMode);
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm text-dim">It will run this workflow</p>
      <ol className="flex flex-wrap items-center gap-1.5 text-sm" aria-label="Workflow">
        {chips.map((c, i) => (
          <li key={c.id} className="flex items-center gap-1.5">
            {i > 0 && <span aria-hidden className="text-dim">→</span>}
            <span className={`rounded-md border border-line bg-sunk px-2 py-0.5 font-medium ${TONE[c.actor].chip}`}>{c.label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The form itself: in a project's dialog the project is fixed; on /tasks/new you pick one. */
export function NewTaskForm({ fixedProject, onCancel }: { fixedProject?: string; onCancel?: () => void }) {
  const router = useRouter();
  const projects = useProjects();
  const { session } = useSession();
  const pipeline = (projects ?? []).filter((p) => p.pipeline);
  const [picked, setProject] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [testFirst, setTestFirst] = useState('');
  const [plan, setPlan] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const project = fixedProject ?? picked;

  useEffect(() => {
    if (fixedProject || picked || !pipeline.length) return;
    const wanted = new URLSearchParams(location.search).get('project') ?? '';
    setProject(pipeline.some((p) => p.id === wanted) ? wanted : pipeline[0].id);
  }, [pipeline, picked, fixedProject]);

  if (!projects) return <State kind="loading" layout="lines" />;
  if (!session?.can.tasks) return <p className="text-sm text-dim">You can read tasks here, but writing them is not open to you.</p>;
  if (fixedProject ? !pipeline.some((p) => p.id === fixedProject) : !pipeline.length) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm">{fixedProject ? `The pipeline is off for ${fixedProject}, so Masna has nowhere to build a task.` : 'No project has the pipeline on, so Masna has nowhere to build a task.'} Turn it on in{' '}
          <Link href={fixedProject ? `/p/${encodeURIComponent(fixedProject)}/settings#workflow` : '/'} className="underline underline-offset-2">
            {fixedProject ? 'its settings' : 'the Get started list on Home'}
          </Link>
          {session.desktop ? '.' : ', or in a terminal:'}
        </p>
        {!session.desktop && <pre className="code overflow-x-auto rounded-md border border-line bg-sunk p-3 text-xs">masna project set {fixedProject ?? '<id>'} --pipeline on --stack node</pre>}
      </div>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setErr(null);
    const r = await postAction('/api/tasks', { project, title, body, testFirst, plan }, session.csrf);
    setBusy(false);
    if (r.ok && r.id) router.push(`/p/${encodeURIComponent(project)}/tasks/${r.num ?? r.id}`);
    else setErr(r.error ?? 'Masna refused.');
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {!fixedProject && (
        <label className="flex flex-col gap-1 text-sm font-medium">
          Project
          <Select value={picked} onChange={setProject} className={MENU} options={pipeline.map((p) => ({ value: p.id, label: `${p.id} (${p.repo})` }))} />
        </label>
      )}
      <label className="flex flex-col gap-1 text-sm font-medium">
        What should be built?
        <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} className={FIELD} placeholder="What should change, in one line" autoFocus />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Details <span className="font-normal text-dim">What it is for, what done looks like, anything to avoid.</span>
        <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={20000} rows={6} className={FIELD} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Plan <span className="font-normal text-dim">For this task only. If the details above are a full spec, your task can be the plan.</span>
        <Select
          value={plan}
          onChange={setPlan}
          className={MENU}
          options={[
            { value: '', label: 'As the project’s workflow says' },
            { value: 'write', label: 'An agent writes a plan' },
            { value: 'task', label: 'My task is the plan' },
            { value: 'off', label: 'Off: straight to the build' },
          ]}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Test first <span className="font-normal text-dim">For this task only.</span>
        <Select
          value={testFirst}
          onChange={setTestFirst}
          className={MENU}
          options={[
            { value: '', label: 'As the project’s workflow says' },
            { value: 'off', label: 'Off' },
            { value: 'same-agent', label: 'The builder writes tests first' },
            { value: 'separate', label: 'A separate agent writes them, then they are locked' },
            { value: 'hidden', label: 'Locked, and some are hidden from the builder' },
          ]}
        />
      </label>
      {project && <WorkflowPath project={project} testFirst={testFirst} plan={plan} />}
      {err && (
        <p role="alert" className="text-sm text-bad">
          {err}
        </p>
      )}
      <div className="flex justify-end gap-2 border-t border-line pt-4">
        {onCancel && (
          <button type="button" onClick={onCancel} className="rounded-md border border-line-2 px-4 py-2 text-sm hover:bg-sunk max-md:py-2.5">
            Cancel
          </button>
        )}
        <button type="submit" disabled={busy || !title.trim()} className="rounded-md bg-main px-4 py-2 text-sm font-medium text-on-main hover:opacity-90 disabled:opacity-50 max-md:py-2.5">
          {busy ? 'Creating…' : 'Create task'}
        </button>
      </div>
    </form>
  );
}

/** /tasks/new: the form on its own page, with a project picker. */
export function NewTask() {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">New task</h1>
      <p className="text-sm text-dim">Masna writes a plan for it, waits for you to approve the plan, then builds it and opens a PR.</p>
      <NewTaskForm />
    </div>
  );
}
