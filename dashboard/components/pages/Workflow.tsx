'use client';

// A project's home: its workflow as a graph. Click a step to see what waits there, what it does,
// this project's settings for it and its last days. The open step is kept in ?step=. "Edit workflow"
// swaps the step panel for the editor, and the graph previews the changes until they are saved.

import { Lock, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { PipelineStageId, PipelineView } from '@api/types.ts';
import { applyWorkflow, defaultStep, stepDiff, visibleSteps } from '../../lib/workflowGraph';
import type { Settings } from '../../lib/workflowEdit';
import { VIEW_MODES, type WorkflowViewMode } from '../../lib/workflowLayout';
import { useSession } from '../LiveProvider';
import { RightPanel } from '../RightPanel';
import { SavedNote } from '../Saving';
import { State } from '../State';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';
import { StepPanel } from '../workflow/StepPanel';
import { TONE } from '../workflow/StepNodeCard';
import { ProjectMemory } from '../workflow/ProjectMemory';
import { ProjectRules } from '../workflow/ProjectRules';
import { LABEL, WorkflowEditor } from '../workflow/WorkflowEditor';
import { WorkflowGraph } from '../workflow/WorkflowGraph';

function Legend() {
  return (
    <ul className="flex gap-3 rounded-lg border border-line bg-panel/95 px-2.5 py-1.5 text-xs shadow-sm" aria-label="Who does each step">
      {(['you', 'agent', 'factory'] as const).map((k) => (
        <li key={k} className="flex items-center gap-1.5">
          <span aria-hidden className={`size-2 rounded-sm ${TONE[k].dot}`} />
          {TONE[k].label}
        </li>
      ))}
    </ul>
  );
}

/** Remembers the view last picked, in this browser. */
const VIEW_KEY = 'masna.wf.view';

function ViewSwitch({ mode, onMode }: { mode: WorkflowViewMode; onMode(m: WorkflowViewMode): void }) {
  return (
    <div role="group" aria-label="How much to show" className="hidden shrink-0 rounded-md border border-line bg-raise p-0.5 md:flex">
      {VIEW_MODES.map((v) => (
        <button
          key={v.id}
          type="button"
          aria-pressed={mode === v.id}
          onClick={() => onMode(v.id)}
          className={`h-8 rounded px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-st-working ${mode === v.id ? 'bg-panel text-ink shadow-sm' : 'text-dim hover:text-ink'}`}
        >
          {v.name}
        </button>
      ))}
    </div>
  );
}

export function Workflow() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const { session } = useSession();
  const { data, error, reload } = useApi<PipelineView>(project ? `/api/projects/${encodeURIComponent(project)}/pipeline` : null, {
    project: project ?? undefined,
    runs: true,
    jobs: true,
  });
  const now = useNow(30_000);
  const [picked, setPicked] = useState<PipelineStageId | null>(null);
  const [editing, setEditing] = useState(false);
  // Bumped on each Edit click, so a collapsed panel opens to show the editor.
  const [expand, setExpand] = useState(0);
  const [saved, setSaved] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState(0);
  // Settings being edited and not saved yet: the graph shows them as a preview.
  const [draft, setDraft] = useState<Settings | null>(null);
  const onDraft = useCallback((s: Settings | null) => setDraft(s), []);
  const [mode, setMode] = useState<WorkflowViewMode>('short');
  useEffect(() => {
    try {
      const saved = VIEW_MODES.find((v) => v.id === localStorage.getItem(VIEW_KEY));
      if (saved) setMode(saved.id);
    } catch {
      /* storage blocked: Short */
    }
  }, []);
  const show = (m: WorkflowViewMode) => {
    setMode(m);
    try {
      localStorage.setItem(VIEW_KEY, m);
    } catch {
      /* storage blocked: this page only */
    }
  };
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const step = q.get('step') ?? location.hash.slice(1); // #gate: an old Pipeline link
    if (step) setPicked(step as PipelineStageId);
    if (q.get('edit') === '1') {
      setEditing(true);
      setExpand(Date.now());
    }
  }, []);

  if (error && !data) return <State kind="error" text={error} />;
  if (!data || !project) return <State kind="loading" text="Loading the workflow…" layout="graph" className="xl:p-6" />;

  const wf = data.workflow;
  const settings = draft ?? wf?.settings;
  const shown = settings ? applyWorkflow(data, settings) : visibleSteps(data);
  // While previewing, mark what the change adds, drops or runs differently from the saved workflow.
  const diff = draft && wf ? stepDiff(applyWorkflow(data, wf.settings), shown) : null;
  const selected = shown.stages.find((s) => s.id === picked) ?? shown.stages.find((s) => s.id === defaultStep(shown.stages))!;
  const url = (step: PipelineStageId, edit: boolean) => `${location.pathname}?step=${step}${edit ? '&edit=1' : ''}`;
  const pick = (id: PipelineStageId) => {
    setPicked(id);
    // A click on a step while nothing is changed leaves the editor for that step.
    const leave = editing && !draft;
    if (leave) setEditing(false);
    history.replaceState(null, '', url(id, editing && !leave));
  };
  const edit = (on: boolean) => {
    setEditing(on);
    if (on) setExpand(Date.now());
    setSaved(null);
    if (!on) setDraft(null);
    history.replaceState(null, '', url(selected.id, on));
    // Below wide screens the editor sits under the graph: bring it into view.
    if (on && !window.matchMedia('(min-width: 1280px)').matches) requestAnimationFrame(() => document.getElementById('wf-edit-h')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  const canEdit = Boolean(wf?.editable && session?.can?.config);
  const locked = (wf?.lockedBy.length ?? 0) > 0;

  return (
    <div className="flex w-full flex-col gap-4 xl:min-h-0 xl:flex-1 xl:flex-row xl:gap-0">
      <section aria-labelledby="wf-h" className="sf-dots flex min-w-0 flex-col gap-4 rounded-xl border border-line p-4 xl:flex-1 xl:overflow-auto xl:rounded-none xl:border-0 xl:p-6">
        <header className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 id="wf-h" className="text-xl font-semibold tracking-tight">
              Workflow
            </h1>
            <div className="flex flex-wrap items-center gap-3">
              <ViewSwitch mode={mode} onMode={show} />
              {wf && !editing && (
                <button
                  type="button"
                  onClick={() => edit(true)}
                  className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md border border-line bg-panel px-3 text-sm font-medium hover:bg-raise"
                  title={canEdit ? 'Pick a preset or change single settings' : 'See the workflow’s settings'}
                >
                  <SlidersHorizontal aria-hidden className="size-4" />
                  {canEdit ? 'Edit workflow' : 'See settings'}
                </button>
              )}
            </div>
          </div>
          {wf ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-panel px-2 py-0.5 font-medium">
                <span className="text-dim">Preset</span>
                {wf.name}
              </span>
              {wf.customized.length > 0 && (
                <span className="rounded-md border border-st-needs/50 px-2 py-0.5 text-xs text-st-needs" title="Settings changed on top of the preset">
                  Changed: {wf.customized.map((k) => LABEL[k].toLowerCase()).join(', ')}
                </span>
              )}
              {locked && (
                <span className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-0.5 text-xs text-dim" title="The workflow cannot change while tasks are on their way to a PR">
                  <Lock aria-hidden className="size-3" />
                  Locked while tasks run
                </span>
              )}
              <span className="text-dim">{wf.summary}</span>
            </div>
          ) : (
            <p className="text-sm text-dim">How work moves through {project}, from your request to a merge that stays green.</p>
          )}
          <SavedNote text={saved} stamp={savedAt} className={saved ? '' : 'hidden'} />
        </header>
        <ProjectRules project={project} />
        <ProjectMemory project={project} />
        {data.policyError && (
          <p role="alert" className="rounded-md border border-st-needs/50 bg-panel px-3 py-2 text-sm">
            The policy file could not be read, so some gate settings are missing: {data.policyError}
          </p>
        )}
        <WorkflowGraph view={shown} mode={mode} limits={{ fixRounds: settings?.fixRounds ?? 0, ciFixRounds: settings?.ciFixRounds ?? 0 }} selected={selected.id} onSelect={pick} legend={<Legend />} preview={Boolean(draft)} diff={diff} />
      </section>
        <RightPanel id="workflow" expand={expand} label={editing ? 'Edit workflow' : 'Selected step'} defaultWidth={416} className="rounded-xl border border-line bg-panel xl:overflow-y-auto xl:rounded-none xl:border-0 xl:border-l">
          {editing && wf ? (
            <WorkflowEditor
              view={wf}
              project={project}
              onDraft={onDraft}
              onClose={() => edit(false)}
              onKeySaved={reload}
              onSaved={async (note) => {
                await reload();
                edit(false);
                setSaved(note);
                setSavedAt(Date.now());
              }}
            />
          ) : (
            <StepPanel key={selected.id} s={selected} project={project} repo={data.repo} days={data.days} now={now} mine={data.prs === 'mine'} />
          )}
        </RightPanel>
    </div>
  );
}
