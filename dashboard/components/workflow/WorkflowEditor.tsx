'use client';

// Changing the project's workflow, in the right-hand panel beside the graph: pick a preset, change
// single settings on top of it, and watch the graph preview the result before saving. While tasks are
// on their way to a PR the workflow is locked, and the editor says which tasks hold it.

import { ChevronRight, Lock, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useState, type ReactNode } from 'react';
import type { WorkflowView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import {
  AGENT_NAME, activeSteps, customized, dirty, draftOf, LATER, MODEL_STEPS, pickPreset, presetSettings, problems, same, effortLevels, setEffort, usualEffort, usualFor, setModel, setSetting, stepAgent, stepModel, summarySteps, workflowPatch,
  isProvider, listedProviders, missingKeys, modelAgent, modelGroups, pickProvider, typedModelProblem, writesFirst,
  type Agent, type Draft, type ModelStep, type SettingKey, type Settings,
} from '../../lib/workflowEdit';
import { CLAUDE_TOKEN } from '../../lib/setup';
import { ConfirmDialog } from '../ConfirmDialog';
import { KeyForm } from '../home/SetupActions';
import { useSession } from '../LiveProvider';
import { LoadingLine, WAIT_DIM, WAIT_FADE } from '../LoadingLine';
import { SaveLabel } from '../Saving';
import { Select } from '../ui/select';
import { Specialists } from './Specialists';

const INPUT = 'h-9 rounded-md border border-line bg-sunk px-2.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-masna/40 disabled:opacity-50';
/** A menu in this form: as tall as the fields beside it, on their background. */
const SELECT = 'h-9 w-full bg-sunk ring-line';
const BTN = 'h-9 max-md:h-10 rounded-md border border-line px-3 text-sm font-medium hover:bg-sunk disabled:pointer-events-none disabled:opacity-50';
const PRIMARY = 'h-9 rounded-md bg-masna px-4 text-sm font-semibold text-on-accent hover:opacity-90 disabled:pointer-events-none disabled:opacity-40';

export const LABEL: Record<SettingKey, string> = {
  buildTasks: 'Build tasks', planMode: 'Plan', planApproval: 'Plan approval', review: 'Review', challenger: 'Challenger', fixRounds: 'Fix rounds',
  blockAt: 'Blocks at', screenshots: 'Visual check', testFirst: 'Test first', testApproval: 'Approve the tests', guardTests: 'Guard existing tests', localCi: 'Local CI', memory: 'Shared memory', fixPrComments: 'Fix PR comments', ciFixRounds: 'Fix failing CI', fixOwnPrCi: 'Fix CI on your PRs', reviewOwnPrs: 'Review your own PRs', maxReviewLines: 'Too big to review', reviewTests: 'Reviewer tests', maxTaskCost: 'Cost limit per task', models: 'Models', efforts: 'Effort', specialists: 'Specialist reviewers', specialistsEveryRound: 'Specialists every round', webAccess: 'Allow any site', webSites: 'Extra sites', memoryPr: 'Notes by pull request',
};

const PLAN_HINT: Record<Settings['planMode'], string> = {
  write: 'An agent reads your task and the repository and writes a plan, keeping the details you gave.',
  task: 'For tasks that are a full spec. It is built as written after a quick read of its files and steps, and waits for you only if an approver rule covers them or the task and the code disagree.',
  off: 'No agent run before the build. No step checklist for the reviewer and no flag for files outside a plan. Paths with approvers still need them before the merge.',
};

const TEST_FIRST_HINT: Record<Settings['testFirst'], string> = {
  off: 'Tests are written along with the code, or not at all.',
  'same-agent': 'The builder is told to write failing tests first. Nothing enforces it.',
  separate: 'Another agent writes the tests from your request and the plan. They must fail first, and the builder cannot change them.',
  hidden: 'As above, and some tests are kept from the builder and only run on the result.',
};

/** One site a line. Kept as typed until the field is left, so a half-written line is not cut. */
function SiteList({ id, sites, set, disabled }: { id: string; sites: string[]; set: (v: string[]) => void; disabled: boolean }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <textarea
      id={id}
      rows={3}
      value={text ?? sites.join('\n')}
      disabled={disabled}
      spellCheck={false}
      placeholder="docs.example.com"
      onChange={(e) => {
        setText(e.target.value);
        set(e.target.value.split(/[\s,]+/).filter(Boolean));
      }}
      onBlur={() => setText(null)}
      className="w-full rounded-md border border-line bg-sunk px-2.5 py-2 font-mono text-xs disabled:opacity-50"
    />
  );
}

function Switch({ id, on, set, disabled, label }: { id: string; on: boolean; set: (v: boolean) => void; disabled: boolean; label?: string }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => set(!on)}
      className={`sf-tap relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? 'bg-ok' : 'bg-line'}`}
    >
      <span aria-hidden className={`absolute top-0.5 size-4 rounded-full bg-panel shadow-sm transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  );
}

/** One setting. Switches sit beside their words; other controls go under them, full width. */
function Setting({ k, hint, children, changed, from, inline, reset }: { k: SettingKey; hint: string; children: ReactNode; changed: boolean; from: string; inline?: boolean; reset?: () => void }) {
  const words = (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <label htmlFor={`wf-${k}`} className="text-sm font-medium">
          {LABEL[k]}
        </label>
        {changed && (
          <span className="inline-flex items-center gap-1 text-xs text-you">
            <span aria-hidden className="size-1.5 rounded-full bg-you" />
            changed
          </span>
        )}
        {changed && reset && (
          <button type="button" onClick={reset} title={`Back to ${from}’s setting`} className="inline-flex items-center gap-1 text-xs text-dim underline-offset-2 hover:text-ink hover:underline">
            <RotateCcw aria-hidden className="size-3" />
            Undo
          </button>
        )}
      </div>
      <span className="text-xs text-dim">{hint}</span>
      {LATER[k] && <span className="text-xs text-dim italic">{LATER[k]}</span>}
    </div>
  );
  return inline ? (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      {words}
      <div className="pt-0.5">{children}</div>
    </div>
  ) : (
    <div className="flex flex-col gap-2 px-4 py-3">
      {words}
      {children}
    </div>
  );
}

/** Where a key comes from, in one sentence; the Settings page has the details. */
const KEY_FROM: Record<string, string> = {
  [CLAUDE_TOKEN]: 'Paste the token claude setup-token prints, or press Sign in to Claude under Credentials in Settings.',
  OPENAI_API_KEY: 'Create it at platform.openai.com/api-keys.',
  OPENCODE_API_KEY: 'Create it at opencode.ai/auth.',
};

const OTHER = '__other';

/**
 * One row's provider and model. A step can inherit both (`inherit`); the default row cannot.
 * The stored value is a model name, or the provider's name when no model was picked for it.
 */
function ProviderModel({ row, view, settings, inherit, set, disabled, label }: {
  row: ModelStep | 'default'; view: WorkflowView; settings: Settings; inherit: { provider: string; model: string } | null; set: (m: string | null) => void; disabled: boolean; label: string;
}) {
  const own = settings.models?.[row] ?? null;
  const provider: Agent | null = own ? modelAgent(own) : row === 'default' ? view.agents.runner : null;
  const model = own && !isProvider(own) ? own : null;
  const groups = provider ? modelGroups(view, provider) : [];
  const listed = model === null || groups.some((g) => g.models.some((m) => m.id === model));
  const [typing, setTyping] = useState(!listed);
  const [wrong, setWrong] = useState<string | null>(null);
  useEffect(() => {
    setTyping(!listed);
    setWrong(null);
  }, [listed, provider]);
  const type = (text: string) => {
    const m = text.trim();
    if (!m || !provider) return;
    const problem = typedModelProblem(provider, m);
    setWrong(problem);
    if (!problem) set(m);
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-2">
        <Select
          id={`wf-provider-${row}`}
          label={`${label} provider`}
          className={SELECT}
          value={provider ?? ''}
          disabled={disabled}
          onChange={(v) => set(pickProvider(view, row, (v || null) as Agent | null))}
          options={[
            ...(inherit ? [{ value: '', label: inherit.provider }] : []),
            ...listedProviders(view, settings).map((a) => ({ value: a as string, label: `${AGENT_NAME[a]}${a !== 'opencode' && !view.providers[a].ready ? ' (no key)' : ''}` })),
          ]}
        />
        {provider ? (
          <Select
            id={`wf-model-${row}`}
            label={`${label} model`}
            className={SELECT}
            value={typing ? OTHER : (model ?? '')}
            disabled={disabled}
            onChange={(v) => {
              if (v === OTHER) return setTyping(true);
              setTyping(false);
              set(v || pickProvider(view, row, provider));
            }}
            options={[
              { value: '', label: provider === 'opencode' ? 'Choose a model…' : usualFor(view, provider) ? `${usualFor(view, provider)!.name} (default)` : `${AGENT_NAME[provider]}’s default` },
              ...groups.flatMap((g) => g.models.map((m) => ({ value: m.id, label: m.name, disabled: g.locked, group: g.label || undefined }))),
              { value: OTHER, label: 'Another model…' },
            ]}
          />
        ) : (
          <Select id={`wf-model-${row}`} label={`${label} model`} className={`${SELECT} text-xs`} disabled value="" onChange={() => {}} options={[{ value: '', label: inherit?.model ?? '' }]} />
        )}
      </div>
      {typing && provider && (
        <input
          key={provider}
          aria-label={`${label}: model name`}
          aria-invalid={wrong ? true : undefined}
          className={`${INPUT} mono w-full`}
          placeholder={provider === 'opencode' ? 'provider/model' : 'model name'}
          defaultValue={listed ? '' : (model ?? '')}
          disabled={disabled}
          onBlur={(e) => type(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && type((e.target as HTMLInputElement).value)}
        />
      )}
      {wrong && <p className="text-xs text-you">{wrong}</p>}
    </div>
  );
}

function Effort({ row, label, view, settings, agent, model, set, disabled }: {
  row: ModelStep | 'default'; label: string; view: WorkflowView; settings: Settings; agent: Agent; model: string | null; set: (e: string | null) => void; disabled: boolean;
}) {
  const own = settings.efforts?.[row] ?? '';
  const levels = effortLevels(view, agent, model);
  if (!levels.length) return null;
  const usual = usualEffort(view, agent, model);
  // Specialists with no model of their own run as Review does, its effort included.
  const review = row === 'specialists' && !settings.models?.specialists ? settings.efforts?.review : undefined;
  const fallback = settings.efforts?.default && view.effortChoices[agent].includes(settings.efforts.default) ? `${settings.efforts.default} (from Default)` : null;
  const inherited = row === 'default' ? null : review ? `${review} (from Review)` : fallback;
  return (
    <label className="grid grid-cols-[8rem_minmax(0,1fr)] items-center gap-2">
      <span className="text-xs text-dim">Effort</span>
      <Select
        label={`${label} effort`}
        className={SELECT}
        value={own}
        disabled={disabled}
        onChange={(v) => set(v || null)}
        options={[
          { value: '', label: inherited ?? (usual ? `${usual} (default)` : `${AGENT_NAME[agent]}’s default`) },
          ...levels.map((l) => ({ value: l, label: l })),
          ...(own && !levels.includes(own) ? [{ value: own, label: `${own} (this model may not take it)` }] : []),
        ]}
      />
    </label>
  );
}

function Group({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border border-line">
      <div className="flex items-center justify-between gap-3 border-b border-line bg-sunk/50 px-4 py-2.5">
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside}
      </div>
      <div className="flex flex-col divide-y divide-line">{children}</div>
    </section>
  );
}

/** The agents that still need a key, each with a field to save it. Not part of the workflow, so a running task does not lock it. */
function AgentKeys({ view, desktop, onSaved }: { view: WorkflowView; desktop: boolean; onSaved: () => Promise<void> }) {
  const missing = missingKeys(view);
  if (!missing.length) return null;
  return (
    <Group title="Agent keys">
      {missing.map(({ agent, env, why }) => (
        <div key={agent} className="flex min-w-0 flex-col gap-2 px-4 py-3">
          <div className="flex flex-col gap-0.5">
            <span className="text-sm font-medium">{AGENT_NAME[agent]}</span>
            <span className="text-xs text-dim">{why}</span>
          </div>
          <KeyForm
            name={env}
            onSaved={onSaved}
            hint={
              <>
                {KEY_FROM[env] && <>{KEY_FROM[env]} </>}It is stored in your Masna folder on this computer and never shown again.
              </>
            }
          />
          {!desktop && (
            <p className="text-xs text-dim">
              Or in a terminal: <code className="code whitespace-nowrap">masna env set {env}</code>, then restart Masna.
            </p>
          )}
        </div>
      ))}
    </Group>
  );
}

/** `onDraft` gets the settings being edited while they differ from the saved ones (null otherwise), so the graph can preview them. */
export function WorkflowEditor({
  view,
  project,
  onSaved,
  onKeySaved,
  onDraft,
  onClose,
}: {
  view: WorkflowView;
  project: string;
  /** Called after a save; the editor stays busy until its promise settles (the new data is in). */
  onSaved: (note: string) => Promise<void>;
  /** An agent's key was saved: look again at which agents can be picked. */
  onKeySaved: () => Promise<void>;
  onDraft?: (s: Settings | null) => void;
  onClose: () => void;
}) {
  const { session } = useSession();
  const [d, setD] = useState<Draft>(() => draftOf(view));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const presetsName = useId();
  // A change from the CLI comes back as new data: start from it.
  useEffect(() => setD(draftOf(view)), [view.hash]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = dirty(view, d);
  useEffect(() => onDraft?.(changed ? d.settings : null), [changed, d, onDraft]);
  useEffect(() => () => onDraft?.(null), [onDraft]);

  const locked = view.lockedBy.length > 0;
  const canEdit = view.editable && Boolean(session?.can?.config);
  const off = locked || !canEdit || busy;
  const s = d.settings;
  const changedKeys = customized(view, d);
  const bad = problems(s, view);
  const set = <K extends SettingKey>(k: K, v: Settings[K]) => setD(setSetting(d, k, v));
  const presetName = view.presets.find((p) => p.id === d.preset)!.name;
  const ch = (k: SettingKey) => changedKeys.includes(k);
  const steps = summarySteps(s);
  const base = presetSettings(view, d.preset);
  const back = (k: SettingKey) => () => setD(setSetting(d, k, base[k]));
  const [asking, setAsking] = useState(false);
  const pending = [
    ...(view.preset !== d.preset ? [`Switching to ${presetName}`] : []),
    ...(changedKeys.length ? [`${changedKeys.length} setting${changedKeys.length === 1 ? '' : 's'} changed`] : []),
  ];
  const close = () => (changed ? setAsking(true) : onClose());
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => document.getElementById('wf-edit-h')?.focus({ preventScroll: true }), []);

  const save = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    const r = await postAction(`/api/projects/${encodeURIComponent(project)}/config`, { patch: workflowPatch(view, d) }, session.csrf);
    if (r.ok) {
      // Stay busy, with the preview on screen, until the saved workflow is back from the factory.
      await onSaved(r.note ?? `Saved. New tasks use ${presetName}${changedKeys.length ? ' with your changes' : ''}.`);
      return;
    }
    setBusy(false);
    setError(r.error ?? 'Masna refused.');
  };

  const ciRounds = (
                <Setting k="ciFixRounds" reset={back('ciFixRounds')} hint="When CI fails on one of Masna’s PRs (or yours, with Fix CI on your PRs), it reads the log and pushes a fix. After these rounds the PR is yours. 0 is off." changed={ch('ciFixRounds')} from={presetName}>
                  <div className="flex items-center gap-2">
                    <input
                      id="wf-ciFixRounds"
                      type="number"
                      min={0}
                      max={5}
                      className={`${INPUT} w-20`}
                      value={s.ciFixRounds}
                      disabled={off}
                      onChange={(e) => set('ciFixRounds', Math.max(0, Math.min(5, Math.round(Number(e.target.value) || 0))))}
                    />
                    <span className="text-sm text-dim">{s.ciFixRounds === 1 ? 'round' : 'rounds'}, at most 5</span>
                  </div>
                </Setting>
  );
  return (
    <section aria-labelledby="wf-edit-h" aria-busy={busy} className="relative flex min-h-full flex-col">
      <LoadingLine show={busy} label="Applying to the workflow" />
      <header className="flex flex-col gap-1 border-b border-line px-5 pt-5 pb-4 pr-14 xl:px-6 xl:pt-6 xl:pr-14">
        <h2 id="wf-edit-h" tabIndex={-1} className="scroll-mt-20 text-xl font-semibold tracking-tight outline-none">
          Edit workflow
        </h2>
        <p className="text-sm text-dim">The graph shows your changes as you make them.</p>
      </header>

      <div className={`flex flex-1 flex-col gap-6 px-5 pt-5 pb-6 ${WAIT_FADE} xl:px-6 ${busy ? `pointer-events-none ${WAIT_DIM}` : ''}`}>
        {locked && (
          <div role="alert" className="flex gap-3 rounded-lg border border-you/50 bg-you/5 px-3.5 py-3 text-sm">
            <Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-you" />
            <div className="flex min-w-0 flex-col gap-1">
              <p className="font-medium">Locked while tasks are on their way to a pull request</p>
              <p className="text-dim">Let these reach a PR, or cancel them, then change the workflow.</p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {view.lockedBy.map((t) => (
                  <li key={t.id} className="min-w-0">
                    <Link href={`/p/${encodeURIComponent(project)}/tasks/${t.num}`} className="text-masna underline underline-offset-2">
                      #{t.num} {t.title}
                    </Link>{' '}
                    <span className="text-dim">({t.state.replace('_', ' ')})</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {!canEdit && !locked && <p className="rounded-lg border border-line bg-sunk px-3.5 py-3 text-sm text-dim">You can see this workflow but not change it.</p>}

        <fieldset disabled={off} className="flex min-w-0 flex-col gap-3">
          <legend className="mb-2 text-sm font-semibold">Preset</legend>
          <div role="radiogroup" aria-label="Preset" className="flex gap-1 rounded-lg border border-line bg-sunk p-1">
            {view.presets.map((p) => {
              const on = p.id === d.preset;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  name={presetsName}
                  onClick={() => setD(pickPreset(view, p.id, d.settings))}
                  onKeyDown={(e) => {
                    const i = view.presets.findIndex((x) => x.id === d.preset);
                    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
                    if (!step) return;
                    e.preventDefault();
                    const next = view.presets[(i + step + view.presets.length) % view.presets.length];
                    setD(pickPreset(view, next.id, d.settings));
                    (e.currentTarget.parentElement?.querySelector(`[data-preset="${next.id}"]`) as HTMLElement | null)?.focus();
                  }}
                  tabIndex={on ? 0 : -1}
                  data-preset={p.id}
                  className={`relative flex-auto rounded-md px-2.5 py-1.5 text-center whitespace-nowrap text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-masna/50 ${on ? 'bg-panel text-ink shadow-sm ring-1 ring-line' : 'text-dim hover:text-ink'}`}
                >
                  <span className="block">{p.name}</span>
                  {p.id === view.preset && <span aria-label="(in use)" title="In use now" className="absolute top-1 right-1 size-1.5 rounded-full bg-ok" />}
                </button>
              );
            })}
          </div>
          <div className="flex flex-col gap-1 rounded-lg border border-line bg-sunk/40 px-3.5 py-3">
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              {presetName}
              {d.preset === view.preset ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-ok/15 px-2 text-xs font-medium text-ok">in use</span>
              ) : (
                <span className="rounded-full bg-masna/15 px-2 text-xs font-medium text-masna">switching from {view.name}</span>
              )}
            </p>
            <p className="text-sm text-dim">{view.presets.find((p) => p.id === d.preset)!.summary}</p>
          </div>
        </fieldset>

        <fieldset disabled={off} className="flex min-w-0 flex-col gap-4">
          <legend className="mb-3 text-sm font-semibold">
            Settings
            <span className="mt-0.5 block text-xs font-normal text-dim">Start from {presetName}’s. Picking another preset starts over from its own.</span>
          </legend>

          <Group title="Building tasks" aside={<Switch id="wf-buildTasks" label="Build tasks" on={s.buildTasks} set={(v) => set('buildTasks', v)} disabled={off} />}>
            {s.buildTasks ? (
              <>
                <Setting k="planMode" reset={back('planMode')} hint={PLAN_HINT[s.planMode]} changed={ch('planMode')} from={presetName}>
                  <Select
                    id="wf-planMode"
                    className={SELECT}
                    value={s.planMode}
                    onChange={(v) => set('planMode', v)}
                    options={[
                      { value: 'write', label: 'An agent writes a plan' },
                      { value: 'task', label: 'My task is the plan' },
                      { value: 'off', label: 'Off: straight to the build' },
                    ]}
                  />
                </Setting>
                {s.planMode === 'write' && <Setting k="planApproval" reset={back('planApproval')} hint="Plans touching files with named approvers always wait for them." changed={ch('planApproval')} from={presetName}>
                  <Select
                    id="wf-planApproval"
                    className={SELECT}
                    value={s.planApproval}
                    onChange={(v) => set('planApproval', v)}
                    options={[
                      { value: 'always', label: 'Always wait for you' },
                      { value: 'skip-low-risk', label: 'Low-risk plans start on their own' },
                    ]}
                  />
                </Setting>}
                <Setting k="testFirst" reset={back('testFirst')} hint={TEST_FIRST_HINT[s.testFirst]} changed={ch('testFirst')} from={presetName}>
                  <Select
                    id="wf-testFirst"
                    className={SELECT}
                    value={s.testFirst}
                    options={[
                      { value: 'off', label: 'Off' },
                      { value: 'same-agent', label: 'The builder writes tests first' },
                      { value: 'separate', label: 'A separate agent writes them, then they are locked' },
                      { value: 'hidden', label: 'Locked, and some are hidden from the builder' },
                    ]}
                    onChange={(next) => {
                      // Approval only means something with a separate writer.
                      setD((d) => {
                        const out = setSetting(d, 'testFirst', next);
                        return writesFirst(out.settings) ? out : setSetting(out, 'testApproval', false);
                      });
                    }}
                  />
                </Setting>
                {writesFirst(s) && (
                  <Setting k="testApproval" reset={back('testApproval')} hint="The task waits for you to read the tests before anything is built." changed={ch('testApproval')} from={presetName} inline>
                    <Switch id="wf-testApproval" on={s.testApproval} set={(v) => set('testApproval', v)} disabled={off} />
                  </Setting>
                )}
                <Setting k="guardTests" reset={back('guardTests')} hint="Blocks a change that deletes, skips or weakens a test that was already there, unless the plan says it should change." changed={ch('guardTests')} from={presetName} inline>
                  <Switch id="wf-guardTests" on={s.guardTests} set={(v) => set('guardTests', v)} disabled={off} />
                </Setting>
                <Setting k="screenshots" reset={back('screenshots')} hint="When a change touches the UI, opens the changed screens before the review and sends anything newly cut off back to be fixed. Needs proof.screenshots in the policy." changed={ch('screenshots')} from={presetName} inline>
                  <Switch id="wf-screenshots" on={s.screenshots} set={(v) => set('screenshots', v)} disabled={off} />
                </Setting>
                <Setting k="localCi" reset={back('localCi')} hint="Runs the repo’s own GitHub Actions jobs on this computer with act before the PR opens. A failing job goes back to be fixed. Needs act installed." changed={ch('localCi')} from={presetName} inline>
                  <Switch id="wf-localCi" on={s.localCi} set={(v) => set('localCi', v)} disabled={off} />
                </Setting>
                <Setting k="memory" reset={back('memory')} hint="Agents get short notes about this repo. After a merged task that taught something, Masna adds notes and lists them in your Inbox, where you can undo them. A note out of another person's comment waits for your yes." changed={ch('memory')} from={presetName} inline>
                  <Switch id="wf-memory" on={s.memory} set={(v) => set('memory', v)} disabled={off} />
                </Setting>
                {s.memory && (
                  <Setting k="memoryPr" reset={back('memoryPr')} hint="New notes wait in a pull request to .masna/memory.md that you merge, so they live in the repository." changed={ch('memoryPr')} from={presetName} inline>
                    <Switch id="wf-memoryPr" on={s.memoryPr} set={(v) => set('memoryPr', v)} disabled={off} />
                  </Setting>
                )}
                <Setting k="fixPrComments" reset={back('fixPrComments')} hint="Check review comments on Masna’s PRs and fix the real ones." changed={ch('fixPrComments')} from={presetName} inline>
                  <Switch id="wf-fixPrComments" on={s.fixPrComments} set={(v) => set('fixPrComments', v)} disabled={off} />
                </Setting>
                {ciRounds}
              </>
            ) : (
              <p className="px-4 py-3 text-sm text-dim">Off: Masna plans and builds nothing from your requests{ch('buildTasks') ? '' : ` in ${presetName}`}.</p>
            )}
          </Group>

          <Group title="Agent review">
            <Setting k="review" reset={back('review')} hint="Who checks the change before the PR." changed={ch('review')} from={presetName}>
              <Select
                id="wf-review"
                className={SELECT}
                value={s.review}
                onChange={(v) => set('review', v)}
                options={[
                  { value: 'single', label: 'One reviewer' },
                  { value: 'debate', label: 'Reviewer and challenger' },
                  { value: 'off', label: 'Off' },
                ]}
              />
            </Setting>
            {s.review !== 'off' && (
              <>
                <Setting k="blockAt" reset={back('blockAt')} hint="P5 is critical, P1 a nitpick. Findings at or above this block the PR." changed={ch('blockAt')} from={presetName}>
                  <Select
                    id="wf-blockAt"
                    className={SELECT}
                    value={String(s.blockAt)}
                    onChange={(v) => set('blockAt', Number(v) as Settings['blockAt'])}
                    options={[
                      { value: '5', label: 'P5 only' },
                      { value: '4', label: 'P4 and up' },
                      { value: '3', label: 'P3 and up' },
                    ]}
                  />
                </Setting>
              </>
            )}
            {s.buildTasks && (
              <>
                <Setting k="fixRounds" reset={back('fixRounds')} hint="After these, a blocking review waits for you. Retry gives as many again." changed={ch('fixRounds')} from={presetName}>
                    <div className="flex items-center gap-2">
                      <input
                        id="wf-fixRounds"
                        type="number"
                        min={0}
                        max={5}
                        className={`${INPUT} w-20`}
                        value={s.fixRounds}
                        onChange={(e) => set('fixRounds', Math.max(0, Math.min(5, Math.round(Number(e.target.value) || 0))))}
                      />
                      <span className="text-sm text-dim">{s.fixRounds === 1 ? 'round' : 'rounds'}, at most 5</span>
                    </div>
                  </Setting>
                <Setting k="maxTaskCost" reset={back('maxTaskCost')} hint="A task that has cost this much starts no new agent until you press Resume, which allows as much again." changed={ch('maxTaskCost')} from={presetName}>
                  <div className="flex items-center gap-2">
                    <input
                      id="wf-maxTaskCost"
                      type="number"
                      min={1}
                      step="any"
                      placeholder="No limit"
                      className={`${INPUT} w-28`}
                      value={s.maxTaskCost ?? ''}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        set('maxTaskCost', e.target.value === '' || !(n > 0) ? null : Math.min(n, 10000));
                      }}
                    />
                    <span className="text-sm text-dim">{s.maxTaskCost == null ? 'empty means no limit' : 'USD'}</span>
                  </div>
                </Setting>
                {s.review !== 'off' && (
                  <Setting k="maxReviewLines" reset={back('maxReviewLines')} hint="Bigger changes skip the agent review and open as a draft PR for you." changed={ch('maxReviewLines')} from={presetName}>
                    <div className="flex items-center gap-2">
                      <input
                        id="wf-maxReviewLines"
                        type="number"
                        min={1}
                        placeholder="No limit"
                        className={`${INPUT} w-28`}
                        value={s.maxReviewLines ?? ''}
                        onChange={(e) => {
                          const n = Math.round(Number(e.target.value));
                          set('maxReviewLines', e.target.value === '' || !(n >= 1) ? null : Math.min(n, 100000));
                        }}
                      />
                      <span className="text-sm text-dim">{s.maxReviewLines == null ? 'empty means no limit' : 'changed lines'}</span>
                    </div>
                  </Setting>
                )}
              </>
            )}
            {s.review !== 'off' && (
              <Setting k="reviewTests" reset={back('reviewTests')} hint="The most tests the reviewers may ask Masna to run in one review round. Each runs your whole test command. 0 is off." changed={ch('reviewTests')} from={presetName}>
                <div className="flex items-center gap-2">
                  <input
                    id="wf-reviewTests"
                    type="number"
                    min={0}
                    max={10}
                    className={`${INPUT} w-20`}
                    value={s.reviewTests}
                    disabled={off}
                    onChange={(e) => set('reviewTests', Math.max(0, Math.min(10, Math.round(Number(e.target.value) || 0))))}
                  />
                  <span className="text-sm text-dim">{s.reviewTests === 1 ? 'test' : 'tests'} per round, at most 10</span>
                </div>
              </Setting>
            )}
            {s.review !== 'off' && (
              <Setting k="specialistsEveryRound" reset={back('specialistsEveryRound')} hint="Off: each specialist reads the change once, and after a fix the main reviewer checks what they found. On: they run again every round, which costs more." changed={ch('specialistsEveryRound')} from={presetName} inline>
                <Switch id="wf-specialistsEveryRound" on={s.specialistsEveryRound} set={(v) => set('specialistsEveryRound', v)} disabled={off} />
              </Setting>
            )}
            {s.review !== 'off' ? (
              <Setting k="specialists" hint="Extra reviewers that run after the main one. Each checks the change for one kind of problem. Tick the risk levels it should run on; the rules in your policy file decide a change’s risk." changed={ch('specialists')} from={presetName}>
                <Specialists view={view} d={d} setD={setD} disabled={off} />
              </Setting>
            ) : (
              (Object.keys(view.policySpecialists?.byTier ?? {}).length > 0 || (view.policySpecialists?.byPath.length ?? 0) > 0) && (
                <p className="px-4 py-3 text-sm text-you">Review is off, so no specialist reviewer runs, not even the ones your policy file requires.</p>
              )
            )}
          </Group>

          <Group title="Web access">
            <Setting k="webAccess" reset={back('webAccess')} hint="Off: the planner and reviewers open only package registries, official documentation, official GitHub and Docker pages, and the sites below. On: any page. They read your code, so a hostile page could try to get it sent out." changed={ch('webAccess')} from={presetName} inline>
              <Switch id="wf-webAccess" on={s.webAccess === 'any'} set={(v) => set('webAccess', v ? 'any' : 'trusted')} disabled={off} />
            </Setting>
            {s.webAccess !== 'any' && (
              <Setting k="webSites" reset={back('webSites')} hint="One per line: docs.example.com, or *.example.com for its subdomains. Add only sites that one owner controls." changed={ch('webSites')} from={presetName}>
                <SiteList id="wf-webSites" sites={s.webSites} set={(v) => set('webSites', v)} disabled={off} />
              </Setting>
            )}
          </Group>

          <Group title="Pull requests you open">
            <Setting k="reviewOwnPrs" reset={back('reviewOwnPrs')} hint="Masna reviews the pull requests you open yourself too." changed={ch('reviewOwnPrs')} from={presetName} inline>
              <Switch id="wf-reviewOwnPrs" on={s.reviewOwnPrs} set={(v) => set('reviewOwnPrs', v)} disabled={off} />
            </Setting>
            <Setting k="fixOwnPrCi" reset={back('fixOwnPrCi')} hint="When CI fails on a PR you opened, Masna pushes a fix onto your branch, for the rounds set under Fix failing CI. Never anyone else's PR." changed={ch('fixOwnPrCi')} from={presetName} inline>
              <Switch id="wf-fixOwnPrCi" on={s.fixOwnPrCi} set={(v) => set('fixOwnPrCi', v)} disabled={off} />
            </Setting>
            {!s.buildTasks && s.fixOwnPrCi && ciRounds}
          </Group>
          <Group
            title="Models"
            aside={
              ch('models') || ch('efforts') ? (
                <button type="button" onClick={() => setD(setSetting(setSetting(d, 'models', base.models), 'efforts', base.efforts))} className="inline-flex items-center gap-1 text-xs text-dim hover:text-ink hover:underline">
                  <RotateCcw aria-hidden className="size-3" />
                  Undo
                </button>
              ) : undefined
            }
          >
            <div className="flex flex-col gap-2 px-4 py-3">
              <div className="flex flex-col gap-0.5">
                <label htmlFor="wf-model-default" className="text-sm font-medium">
                  Default
                </label>
                <span className="text-xs text-dim">Every step left on “Default” uses this.</span>
              </div>
              <ProviderModel row="default" label="Default" view={view} settings={s} inherit={null} set={(m) => setD(setModel(d, 'default', m))} disabled={off} />
              <Effort row="default" label="Default" view={view} settings={s} agent={s.models?.default ? modelAgent(s.models.default) : view.agents.runner} model={s.models?.default ?? null} set={(x) => setD(setEffort(d, 'default', x))} disabled={off} />
            </div>
            {activeSteps(s).map((step: ModelStep) => {
              const info = MODEL_STEPS.find((x) => x.id === step)!;
              const left = { ...s, models: { default: s.models?.default, ...(step === 'specialists' ? { review: s.models?.review } : {}) } };
              const agent = stepAgent(view, left, step);
              const inherited = stepModel(left, step, agent);
              const name = inherited ? (view.modelChoices[agent].find((c) => c.id === inherited)?.name ?? inherited) : agent === 'opencode' ? 'no model yet' : (usualFor(view, agent)?.name ?? 'default');
              const provider = step === 'challenge' ? 'Automatic' : step === 'specialists' ? 'As Review' : step === 'review' && view.agents.reviewer !== view.agents.runner ? 'Project’s own' : 'Default';
              const changedHere = !same(s.models?.[step], base.models?.[step]) || !same(s.efforts?.[step], base.efforts?.[step]);
              return (
                <div key={step} className="flex flex-col gap-2 px-4 py-3">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <label htmlFor={`wf-provider-${step}`} className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
                      {info.name}
                      {changedHere && (
                        <span className="inline-flex items-center gap-1 text-xs font-normal text-you">
                          <span aria-hidden className="size-1.5 rounded-full bg-you" />
                          changed
                        </span>
                      )}
                    </label>
                    <span className="text-xs text-dim">{info.hint}</span>
                  </div>
                  <ProviderModel
                    row={step}
                    label={info.name}
                    view={view}
                    settings={s}
                    inherit={{ provider, model: `${AGENT_NAME[agent]}, ${name}` }}
                    set={(m) => {
                      const next = setModel(d, step, m);
                      // "Automatic" also drops a challenger the workflow names.
                      setD(step === 'challenge' && !m ? setSetting(next, 'challenger', null) : next);
                    }}
                    disabled={off}
                  />
                  <Effort row={step} label={info.name} view={view} settings={s} agent={stepAgent(view, s, step)} model={stepModel(s, step, stepAgent(view, s, step))} set={(x) => setD(setEffort(d, step, x))} disabled={off} />
                </div>
              );
            })}
            <p className="px-4 py-3 text-xs text-dim">Tasks keep the models they started with. A model your sign-in cannot use makes that step fail with the agent’s message.</p>
          </Group>
        </fieldset>

        {canEdit && <AgentKeys view={view} desktop={Boolean(session?.desktop)} onSaved={onKeySaved} />}

        <section aria-labelledby="wf-sum-h" className="flex flex-col gap-2 rounded-lg border border-line bg-sunk/50 px-3.5 py-3">
          <h3 id="wf-sum-h" className="text-sm font-semibold">
            {steps.length ? 'A task here goes through' : s.reviewOwnPrs ? 'No tasks are built' : 'Nothing runs'}
          </h3>
          {steps.length > 0 ? (
            <ol className="flex flex-wrap items-center gap-x-1 gap-y-1.5 text-xs">
              {steps.map((x, i) => (
                <li key={x} className="flex items-center gap-1">
                  {i > 0 && <ChevronRight aria-hidden className="size-3 text-dim" />}
                  <span className="rounded-md border border-line bg-panel px-1.5 py-0.5">{x}</span>
                </li>
              ))}
            </ol>
          ) : (
            s.reviewOwnPrs && <p className="text-xs text-dim">Pull requests you open get reviewed, then the gate judges them.</p>
          )}
          <p className="text-xs text-dim">Always on, in every workflow: the gate judges every PR, only what passes merges, high-risk and owned paths need a person, and merges are watched.</p>
        </section>
      </div>

      <footer className="sticky bottom-0 flex flex-col gap-2 border-t md:-bottom-7 xl:bottom-0 border-line bg-panel/95 px-5 py-3 backdrop-blur xl:px-6">
        {bad.length > 0 && (
          <ul role="alert" className="flex flex-col gap-0.5 text-sm text-bad">
            {bad.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className="text-sm text-bad">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={PRIMARY} onClick={save} disabled={off || !changed || bad.length > 0}>
            <SaveLabel busy={busy} idle="Save workflow" />
          </button>
          <button type="button" className={BTN} onClick={close} disabled={busy}>
            {changed ? 'Discard' : 'Close'}
          </button>
          <span className="ml-auto text-right text-xs text-dim" role="status">
            {busy ? 'Applying to the workflow…' : changed ? (pending.length ? pending.join(', ') : `Back to ${presetName}’s settings`) : 'No changes yet'}
          </span>
        </div>
        {changedKeys.length > 0 && (
          <button type="button" onClick={() => setD(pickPreset(view, d.preset))} disabled={off} className="inline-flex items-center gap-1 self-start text-xs text-dim hover:text-ink hover:underline disabled:opacity-50">
            <RotateCcw aria-hidden className="size-3" />
            Put every setting back to {presetName}’s
          </button>
        )}
      </footer>
      <ConfirmDialog
        open={asking}
        title="Discard your workflow changes?"
        body="The workflow stays as it is now, and the graph goes back to it."
        confirmLabel="Discard changes"
        danger
        onConfirm={() => {
          setAsking(false);
          onClose();
        }}
        onCancel={() => setAsking(false)}
      />
    </section>
  );
}
