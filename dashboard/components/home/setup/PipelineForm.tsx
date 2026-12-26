'use client';

import { useId, useState, type FormEvent } from 'react';
import { Button } from '../../ui/button';
import { INPUT, LABEL, Problem, Spinner, useSend } from './shared';
import type { SetupWork } from './useSetupWork';

/** Turns the task pipeline on for a project, with the toolchain its agents and tests need. */
export function PipelineForm({ work, onSaved, main = false }: SetupWork & { onSaved?: () => Promise<void> | void; /** The page's next action: drawn as the main button. */ main?: boolean }) {
  const id = useId();
  const [picked, setPicked] = useState('');
  const [chosen, setChosen] = useState('');
  const { busy, error, send } = useSend(onSaved);
  const project = work?.projects.find((p) => p.id === picked) ?? work?.projects[0];
  if (!work || !project) return null;
  const stack = chosen || (project.stack ?? 'node');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(`/api/projects/${encodeURIComponent(project.id)}/config`, { patch: { pipeline: true, ...(project.ownImage ? {} : { agent: { stack } }) } });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-end gap-2">
        {work.projects.length > 1 && (
          <label className={`flex flex-col gap-1 ${LABEL}`}>
            Project
            <select className={INPUT} value={project.id} onChange={(e) => { setPicked(e.target.value); setChosen(''); }}>
              {work.projects.map((p) => (
                <option key={p.id}>{p.id}</option>
              ))}
            </select>
          </label>
        )}
        {!project.ownImage && (
          <label className={`flex flex-col gap-1 ${LABEL}`}>
            Toolchain
            <select className={INPUT} value={stack} onChange={(e) => setChosen(e.target.value)} aria-describedby={`${id}-tools`}>
              {work.stacks.map((s) => (
                <option key={s.name}>{s.name}</option>
              ))}
            </select>
          </label>
        )}
        <Button type="submit" variant={main ? 'default' : 'outline'} disabled={busy}>
          {busy && <Spinner />}
          Turn on the pipeline for {project.id}
        </Button>
      </div>
      {!project.ownImage && (
        <p id={`${id}-tools`} className="text-xs text-dim">
          What the agents and your tests run with: {work.stacks.find((s) => s.name === stack)?.tools}.
        </p>
      )}
      {error && <Problem>{error}</Problem>}
    </form>
  );
}
