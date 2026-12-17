'use client';

// A project's home: its workflow as a graph. Click a step to see what waits there, what it does,
// this project's settings for it and its last days. The open step is kept in ?step=.

import { useEffect, useState } from 'react';
import type { PipelineStageId, PipelineView } from '@api/types.ts';
import { defaultStep } from '../../lib/workflowGraph';
import { State } from '../State';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';
import { StepPanel } from '../workflow/StepPanel';
import { TONE } from '../workflow/StepNodeCard';
import { WorkflowGraph } from '../workflow/WorkflowGraph';

export function Workflow() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const { data, error } = useApi<PipelineView>(project ? `/api/projects/${encodeURIComponent(project)}/pipeline` : null, {
    project: project ?? undefined,
    runs: true,
    jobs: true,
  });
  const now = useNow(30_000);
  const [picked, setPicked] = useState<PipelineStageId | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(location.search).get('step') ?? location.hash.slice(1); // #gate: an old Pipeline link
    if (q) setPicked(q as PipelineStageId);
  }, []);

  if (error && !data) return <State kind="error" text={error} />;
  if (!data || !project) return <State kind="loading" text="Loading the workflow…" />;

  const selected = data.stages.find((s) => s.id === picked) ?? data.stages.find((s) => s.id === defaultStep(data.stages))!;
  const pick = (id: PipelineStageId) => {
    setPicked(id);
    history.replaceState(null, '', `${location.pathname}?step=${id}`);
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Workflow</h1>
          <p className="text-sm text-dim">How work moves through {project}, from your request to a merge that stays green.</p>
        </div>
        <ul className="flex flex-wrap gap-4 text-sm text-dim" aria-label="Who does each step">
          {(['you', 'agent', 'factory'] as const).map((k) => (
            <li key={k} className="flex items-center gap-1.5">
              <span aria-hidden className={`size-2 rounded-full ${TONE[k].dot}`} />
              {TONE[k].label}
            </li>
          ))}
        </ul>
      </div>
      {data.policyError && (
        <p role="alert" className="rounded-md border border-st-needs/50 bg-st-needs/10 px-3 py-2 text-sm">
          The policy file could not be read, so some gate settings are missing: {data.policyError}
        </p>
      )}
      <section className="rounded-xl border border-line bg-panel/60 p-4">
        <WorkflowGraph view={data} selected={selected.id} onSelect={pick} />
      </section>
      <StepPanel key={selected.id} s={selected} project={project} days={data.days} now={now} mine={data.prs === 'mine'} />
    </div>
  );
}
