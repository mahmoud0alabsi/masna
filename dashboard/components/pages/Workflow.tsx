'use client';

// A project's workflow as a graph, with three cards under it: what needs you (the gate's rule for
// each risk tier), who does each step, and the rules agents follow. Click a step to open a panel
// with what waits there, what it does, this project's settings for it and its last days; the open
// step is kept in ?step=. "Edit workflow" opens the editor in the same panel, and the graph
// previews the changes until they are saved.

import { ChevronRight, Lock } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { PipelineStageId, PipelineView, PrListView } from '@api/types.ts';
import { riskChip } from '../../lib/chip';
import { presetChip, tierRules, whoDoesEachStep } from '../../lib/workflowCards';
import { applyWorkflow, stepDiff, visibleSteps } from '../../lib/workflowGraph';
import type { Settings } from '../../lib/workflowEdit';
import { VIEW_MODES, type WorkflowViewMode } from '../../lib/workflowLayout';
import { Chip } from '../Chip';
import { useProjects, useSession } from '../LiveProvider';
import { RightPanel } from '../RightPanel';
import { SavedNote } from '../Saving';
import { State } from '../State';
import { Button } from '../ui/button';
import { useApi } from '../useApi';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';
import { StepPanel } from '../workflow/StepPanel';
import { TONE } from '../workflow/StepNodeCard';
import { ProjectRules } from '../workflow/ProjectRules';
import { LABEL, WorkflowEditor } from '../workflow/WorkflowEditor';
import { WorkflowGraph } from '../workflow/WorkflowGraph';

function Legend() {
  return (
    <ul className="ml-auto flex flex-wrap gap-4 text-xs text-dim" aria-label="Who does each step">
      {(['you', 'agent', 'factory'] as const).map((k) => (
        <li key={k} className="flex items-center gap-1.5">
          <span aria-hidden className={`size-[7px] rounded-full ${TONE[k].dot}`} />
          {TONE[k].label}
        </li>
      ))}
    </ul>
  );
}

const CARD = 'rounded-xl bg-sunk px-4 py-3.5 text-[13px] shadow-[inset_0_0_0_1px_var(--line)]';
const CARD_H = 'text-[13px] font-[550]';
const TIER_NAME = { low: 'Low', medium: 'Medium', high: 'High' } as const;

/** The gate's rule for each risk tier, with how far the two lower ones are towards merging without you. */
function WhatNeedsYou({ project }: { project: string }) {
  const summary = useProjects()?.find((p) => p.id === project);
  // The same record as "Towards real auto-merge" on the Pull requests page.
  const { data } = useApi<PrListView>(`/api/projects/${encodeURIComponent(project)}/prs?filter=open`, { project, jobs: true });
  if (!summary) return null;
  return (
    <section aria-labelledby="wf-needs-h" className={CARD}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="wf-needs-h" className={CARD_H}>
          What needs you
        </h2>
        <span className="text-xs text-dim">the gate’s rules</span>
      </div>
      {tierRules(summary, data?.report.tiers ?? null).map((t, i) => (
        <div key={t.tier} className={`grid grid-cols-[64px_1fr] gap-2.5 ${i === 0 ? 'pt-0.5 pb-2.5' : 'border-t border-line py-2.5'}`}>
          <Chip tone={riskChip(t.tier)} className="justify-self-start">
            {TIER_NAME[t.tier]}
          </Chip>
          <div>
            <b className="font-medium">{t.title}</b>
            <p className="text-[12.5px] text-dim">{t.text}</p>
            {t.progress !== undefined && (
              <span role="img" aria-label={`${t.progress}% of the way to merging without you`} className="mt-1.5 block h-1 w-full overflow-hidden rounded-sm bg-panel">
                <span className="block h-full rounded-sm bg-masna" style={{ width: `${t.progress}%` }} />
              </span>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}

/** Which model, or which agent on its own default, does each step of this workflow. */
function WhoDoesEachStep({ rows }: { rows: { label: string; who: string }[] }) {
  return (
    <section aria-labelledby="wf-who-h" className={CARD}>
      <h2 id="wf-who-h" className={`${CARD_H} mb-2`}>
        Who does each step
      </h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3.5 gap-y-[5px] text-[13px]">
        {rows.map((r) => (
          <div key={r.label} className="contents">
            <dt className="text-dim">{r.label}</dt>
            <dd>{r.who}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Remembers the view last picked, in this browser. */
const VIEW_KEY = 'masna.wf.view';

function ViewSwitch({ mode, onMode }: { mode: WorkflowViewMode; onMode(m: WorkflowViewMode): void }) {
  return (
    <div role="group" aria-label="How much to show" className="hidden shrink-0 gap-0.5 rounded-lg bg-panel p-0.5 shadow-[inset_0_0_0_1px_var(--line)] md:flex">
      {VIEW_MODES.map((v) => (
        <button
          key={v.id}
          type="button"
          aria-pressed={mode === v.id}
          onClick={() => onMode(v.id)}
          className={`h-7 rounded-md px-2.5 text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-masna ${mode === v.id ? 'bg-sunk text-ink shadow-[0_0_0_1px_var(--line-2)]' : 'text-dim hover:text-ink'}`}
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
  if (!data || !project) return <State kind="loading" text="Loading the workflow…" layout="graph" />;

  const wf = data.workflow;
  const settings = draft ?? wf?.settings;
  const shown = settings ? applyWorkflow(data, settings) : visibleSteps(data);
  // While previewing, mark what the change adds, drops or runs differently from the saved workflow.
  const diff = draft && wf ? stepDiff(applyWorkflow(data, wf.settings), shown) : null;
  // The step whose panel is open: none until one is clicked (or the address names one).
  const selected = shown.stages.find((s) => s.id === picked) ?? null;
  const url = (step: PipelineStageId | null, edit: boolean) => {
    const q = [...(step ? [`step=${step}`] : []), ...(edit ? ['edit=1'] : [])].join('&');
    return `${location.pathname}${q ? `?${q}` : ''}`;
  };
  const pick = (id: PipelineStageId | null) => {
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
    history.replaceState(null, '', url(selected?.id ?? null, on));
    // Below wide screens the editor sits under the graph: bring it into view.
    if (on && !window.matchMedia('(min-width: 1280px)').matches) requestAnimationFrame(() => document.getElementById('wf-edit-h')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  const canEdit = Boolean(wf?.editable && session?.can?.config);
  const locked = (wf?.lockedBy.length ?? 0) > 0;
  const who = wf && settings ? whoDoesEachStep(wf, settings) : [];
  const showEditor = editing && wf;

  return (
    <div className="flex w-full flex-col gap-4 xl:min-h-0 xl:flex-1 xl:flex-row xl:gap-0">
      <section aria-labelledby="wf-h" className="@container flex min-w-0 flex-col gap-4 xl:flex-1 xl:overflow-auto xl:px-[26px] xl:pt-[18px] xl:pb-7">
        <h1 id="wf-h" className="sr-only">
          Workflow of {project}
        </h1>
        <div className="flex flex-wrap items-center gap-2.5">
          {wf ? (
            <span title={[wf.summary, wf.customized.length ? `Changed on top of the preset: ${wf.customized.map((k) => LABEL[k].toLowerCase()).join(', ')}.` : ''].filter(Boolean).join(' ')}>
              <Chip>{presetChip(wf)}</Chip>
            </span>
          ) : (
            <p className="text-[13px] text-dim">How work moves through {project}, from your request to a merge that stays green.</p>
          )}
          {locked && (
            <span title="The workflow cannot change while tasks are on their way to a PR">
              <Chip>
                <Lock aria-hidden className="size-3" />
                Locked while tasks run
              </Chip>
            </span>
          )}
          <SavedNote text={saved} stamp={savedAt} className={saved ? '' : 'hidden'} />
          {wf && !editing && (
            <Button variant="outline" onClick={() => edit(true)} className="ml-auto bg-sunk" title={canEdit ? 'Pick a preset or change single settings' : 'See the workflow’s settings'}>
              {canEdit ? 'Edit workflow' : 'See settings'}
            </Button>
          )}
        </div>
        {data.policyError && (
          <details role="alert" className="group rounded-lg bg-you-bg px-3 py-1.5 text-[12.5px]">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden">
              <ChevronRight aria-hidden className="size-3.5 shrink-0 text-you transition-transform group-open:rotate-90" />
              <span className="text-you">The policy file could not be read, so some gate settings are missing.</span>
              <span className="text-dim underline underline-offset-2 group-open:hidden">Details</span>
            </summary>
            <p className="mono mt-1.5 pl-5 break-words text-dim">{data.policyError}</p>
          </details>
        )}
        <WorkflowGraph view={shown} mode={mode} limits={{ fixRounds: settings?.fixRounds ?? 0, ciFixRounds: settings?.ciFixRounds ?? 0 }} selected={selected?.id ?? null} onSelect={pick} place={project} panelOpen={Boolean(showEditor || selected)} legend={<><ViewSwitch mode={mode} onMode={show} /><Legend /></>} preview={Boolean(draft)} diff={diff} />
        <div className="grid shrink-0 items-start gap-4 @4xl:grid-cols-[1.3fr_1fr_1fr]">
          <WhatNeedsYou project={project} />
          {who.length > 0 && <WhoDoesEachStep rows={who} />}
          <ProjectRules project={project} />
        </div>
      </section>
      {(showEditor || selected) && (
        <RightPanel
          id="workflow"
          expand={expand}
          label={showEditor ? 'Edit workflow' : 'Selected step'}
          defaultWidth={416}
          // The editor has its own way out (it asks before dropping changes); a step is simply put away.
          onClose={showEditor ? undefined : () => pick(null)}
          className="rounded-xl border border-line bg-panel xl:overflow-y-auto xl:rounded-none xl:border-0 xl:border-l"
        >
          {showEditor ? (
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
            selected && <StepPanel key={selected.id} s={selected} project={project} repo={data.repo} days={data.days} now={now} mine={data.prs === 'mine'} />
          )}
        </RightPanel>
      )}
    </div>
  );
}
