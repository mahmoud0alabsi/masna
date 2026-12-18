'use client';

// A project's home: its workflow as a graph. Click a step to see what waits there, what it does,
// this project's settings for it and its last days. The open step is kept in ?step=.

import { RightPanel } from '../RightPanel';
import { useEffect, useState } from 'react';
import type { PipelineStageId, PipelineView } from '@api/types.ts';
import { applyWorkflow, defaultStep, visibleSteps } from '../../lib/workflowGraph';
import type { Settings } from '../../lib/workflowEdit';
import { State } from '../State';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';
import { StepPanel } from '../workflow/StepPanel';
import { TONE } from '../workflow/StepNodeCard';
import { WorkflowEditor } from '../workflow/WorkflowEditor';
import { WorkflowGraph } from '../workflow/WorkflowGraph';

export function Workflow() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const { data, error, reload } = useApi<PipelineView>(project ? `/api/projects/${encodeURIComponent(project)}/pipeline` : null, {
    project: project ?? undefined,
    runs: true,
    jobs: true,
  });
  const now = useNow(30_000);
  const [picked, setPicked] = useState<PipelineStageId | null>(null);
  // Settings being edited and not saved yet: the graph shows them as a preview.
  const [draft, setDraft] = useState<Settings | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(location.search).get('step') ?? location.hash.slice(1); // #gate: an old Pipeline link
    if (q) setPicked(q as PipelineStageId);
  }, []);

  if (error && !data) return <State kind="error" text={error} />;
  if (!data || !project) return <State kind="loading" text="Loading the workflow…" layout="graph" className="xl:p-6" />;

  const settings = draft ?? data.workflow?.settings;
  const shown = settings ? applyWorkflow(data, settings) : visibleSteps(data);
  const selected = shown.stages.find((s) => s.id === picked) ?? shown.stages.find((s) => s.id === defaultStep(shown.stages))!;
  const pick = (id: PipelineStageId) => {
    setPicked(id);
    history.replaceState(null, '', `${location.pathname}?step=${id}`);
  };

  return (
    <div className="flex w-full flex-col gap-4 xl:min-h-0 xl:flex-1 xl:flex-row xl:gap-0">
      <section aria-labelledby="wf-h" className="sf-dots flex min-w-0 flex-col gap-4 rounded-xl border border-line p-4 xl:flex-1 xl:overflow-auto xl:rounded-none xl:border-0 xl:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h1 id="wf-h" className="text-xl font-semibold tracking-tight">
              Workflow
            </h1>
            <p className="text-sm text-dim">How work moves through {project}, from your request to a merge that stays green. Click a step to see it.<span className="hidden md:inline"> Drag to move around; pinch or hold Ctrl and scroll to zoom.</span></p>
          </div>
          <ul className="flex flex-wrap gap-4 rounded-lg border border-line bg-panel px-3 py-1.5 text-sm" aria-label="Who does each step">
            {(['you', 'agent', 'factory'] as const).map((k) => (
              <li key={k} className="flex items-center gap-1.5">
                <span aria-hidden className={`size-2.5 rounded-sm ${TONE[k].dot}`} />
                {TONE[k].label}
              </li>
            ))}
          </ul>
        </div>
        {data.workflow && <WorkflowEditor view={data.workflow} project={project} onSaved={reload} onDraft={setDraft} />}
        {data.policyError && (
          <p role="alert" className="rounded-md border border-st-needs/50 bg-panel px-3 py-2 text-sm">
            The policy file could not be read, so some gate settings are missing: {data.policyError}
          </p>
        )}
        {draft && (
          <p role="status" className="rounded-md border border-st-needs/50 bg-panel px-3 py-2 text-sm">
            Preview: the graph shows the workflow you are editing. Save to use it; tasks keep the workflow they started with.
          </p>
        )}
        <WorkflowGraph view={shown} selected={selected.id} onSelect={pick} />
      </section>
      <RightPanel id="workflow" label="Selected step" defaultWidth={416} className="rounded-xl border border-line bg-panel xl:overflow-y-auto xl:rounded-none xl:border-0 xl:border-l">
        <StepPanel key={selected.id} s={selected} project={project} repo={data.repo} days={data.days} now={now} mine={data.prs === 'mine'} />
      </RightPanel>
    </div>
  );
}
