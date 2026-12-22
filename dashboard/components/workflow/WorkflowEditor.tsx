'use client';

// Changing the project's workflow, in the right-hand panel beside the graph: pick a preset, change
// single settings on top of it, and watch the graph preview the result before saving. While tasks are
// on their way to a PR the workflow is locked, and the editor says which tasks hold it.

import { ChevronRight, Lock, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useState, type ReactNode } from 'react';
import type { WorkflowView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { AGENT_NAME, defaultChoices,
  activeSteps, customized, dirty, draftOf, LATER, MODEL_STEPS, pickPreset, presetSettings, problems, same, setModel, setSetting, stepAgent, stepModel, summarySteps, workflowPatch,
  type Agent, type Draft, type ModelStep, type SettingKey, type Settings,
} from '../../lib/workflowEdit';
import { ConfirmDialog } from '../ConfirmDialog';
import { useSession } from '../LiveProvider';
import { SaveLabel } from '../Saving';

const INPUT = 'h-9 rounded-md border border-line bg-bg px-2.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-st-working/40 disabled:opacity-50';
const BTN = 'h-9 rounded-md border border-line px-3 text-sm font-medium hover:bg-raise disabled:pointer-events-none disabled:opacity-50';
const PRIMARY = 'h-9 rounded-md bg-st-working px-4 text-sm font-semibold text-on-accent hover:opacity-90 disabled:pointer-events-none disabled:opacity-40';

export const LABEL: Record<SettingKey, string> = {
  buildTasks: 'Build tasks', planApproval: 'Plan approval', review: 'Review', challenger: 'Challenger', fixRounds: 'Fix rounds',
  blockAt: 'Blocks at', screenshots: 'Visual check', localCi: 'Local CI', fixPrComments: 'Fix PR comments', ciFixRounds: 'Fix failing CI', fixOwnPrCi: 'Fix CI on your PRs', reviewOwnPrs: 'Review your own PRs', maxReviewLines: 'Too big to review', models: 'Models',
};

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
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? 'bg-st-done' : 'bg-line'}`}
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
          <span className="inline-flex items-center gap-1 text-xs text-st-needs">
            <span aria-hidden className="size-1.5 rounded-full bg-st-needs" />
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

const OTHER = '__other';

/**
 * A model picker: the inherited choice, the models offered for this agent, or a name typed in.
 * `inherit` is what an empty choice means here (the default model, or the agent's own default).
 */
function ModelPicker({ id, value, choices, inherit, set, disabled, label }: {
  id: string; value: string | null; choices: { id: string; name: string }[]; inherit: string; set: (m: string | null) => void; disabled: boolean; label: string;
}) {
  const listed = value === null || choices.some((c) => c.id === value);
  const [typing, setTyping] = useState(!listed);
  useEffect(() => setTyping(!listed), [listed]);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <select
        id={id}
        aria-label={label}
        className={`${INPUT} w-full`}
        value={typing ? OTHER : (value ?? '')}
        disabled={disabled}
        onChange={(e) => {
          if (e.target.value === OTHER) return setTyping(true);
          setTyping(false);
          set(e.target.value || null);
        }}
      >
        <option value="">{inherit}</option>
        {choices.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        <option value={OTHER}>Another model…</option>
      </select>
      {typing && (
        <input
          aria-label={`${label}: model name`}
          className={`${INPUT} mono w-full`}
          placeholder={choices.length ? 'model name, e.g. claude-opus-5-5' : 'model name'}
          defaultValue={listed ? '' : (value ?? '')}
          disabled={disabled}
          onBlur={(e) => set(e.target.value.trim() || null)}
          onKeyDown={(e) => e.key === 'Enter' && set((e.target as HTMLInputElement).value.trim() || null)}
        />
      )}
    </div>
  );
}

function Group({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border border-line">
      <div className="flex items-center justify-between gap-3 border-b border-line bg-raise/50 px-4 py-2.5">
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside}
      </div>
      <div className="flex flex-col divide-y divide-line">{children}</div>
    </section>
  );
}

/** `onDraft` gets the settings being edited while they differ from the saved ones (null otherwise), so the graph can preview them. */
export function WorkflowEditor({
  view,
  project,
  onSaved,
  onDraft,
  onClose,
}: {
  view: WorkflowView;
  project: string;
  /** Called after a save; the editor stays busy until its promise settles (the new data is in). */
  onSaved: (note: string) => Promise<void>;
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
    setError(r.error ?? 'The factory refused.');
  };

  const ciRounds = (
                <Setting k="ciFixRounds" reset={back('ciFixRounds')} hint="When CI fails on a factory PR (or yours, with Fix CI on your PRs), it reads the log and pushes a fix. After these rounds the PR is yours. 0 is off." changed={ch('ciFixRounds')} from={presetName}>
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
    <section aria-labelledby="wf-edit-h" aria-busy={busy} className="flex min-h-full flex-col">
      <header className="flex flex-col gap-1 border-b border-line px-5 pt-5 pb-4 pr-14 xl:px-6 xl:pt-6 xl:pr-14">
        <h2 id="wf-edit-h" tabIndex={-1} className="scroll-mt-20 text-xl font-semibold tracking-tight outline-none">
          Edit workflow
        </h2>
        <p className="text-sm text-dim">The graph shows your changes as you make them.</p>
      </header>

      <div className={`flex flex-1 flex-col gap-6 px-5 pt-5 pb-6 transition-opacity xl:px-6 ${busy ? 'pointer-events-none opacity-60' : ''}`}>
        {locked && (
          <div role="alert" className="flex gap-3 rounded-lg border border-st-needs/50 bg-st-needs/5 px-3.5 py-3 text-sm">
            <Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-st-needs" />
            <div className="flex min-w-0 flex-col gap-1">
              <p className="font-medium">Locked while tasks are on their way to a pull request</p>
              <p className="text-dim">Let these reach a PR, or cancel them, then change the workflow.</p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {view.lockedBy.map((t) => (
                  <li key={t.id} className="min-w-0">
                    <Link href={`/p/${encodeURIComponent(project)}/tasks/${t.id}`} className="text-st-working underline underline-offset-2">
                      #{t.id} {t.title}
                    </Link>{' '}
                    <span className="text-dim">({t.state.replace('_', ' ')})</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {!canEdit && !locked && <p className="rounded-lg border border-line bg-raise px-3.5 py-3 text-sm text-dim">You can see this workflow but not change it.</p>}

        <fieldset disabled={off} className="flex flex-col gap-3">
          <legend className="mb-2 text-sm font-semibold">Preset</legend>
          <div role="radiogroup" aria-label="Preset" className="flex gap-1 rounded-lg border border-line bg-bg p-1">
            {view.presets.map((p) => {
              const on = p.id === d.preset;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  name={presetsName}
                  onClick={() => setD(pickPreset(view, p.id))}
                  onKeyDown={(e) => {
                    const i = view.presets.findIndex((x) => x.id === d.preset);
                    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
                    if (!step) return;
                    e.preventDefault();
                    const next = view.presets[(i + step + view.presets.length) % view.presets.length];
                    setD(pickPreset(view, next.id));
                    (e.currentTarget.parentElement?.querySelector(`[data-preset="${next.id}"]`) as HTMLElement | null)?.focus();
                  }}
                  tabIndex={on ? 0 : -1}
                  data-preset={p.id}
                  className={`relative flex-auto rounded-md px-2.5 py-1.5 text-center whitespace-nowrap text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-st-working/50 ${on ? 'bg-panel text-ink shadow-sm ring-1 ring-line' : 'text-dim hover:text-ink'}`}
                >
                  <span className="block">{p.name}</span>
                  {p.id === view.preset && <span aria-label="(in use)" title="In use now" className="absolute top-1 right-1 size-1.5 rounded-full bg-st-done" />}
                </button>
              );
            })}
          </div>
          <div className="flex flex-col gap-1 rounded-lg border border-line bg-raise/40 px-3.5 py-3">
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              {presetName}
              {d.preset === view.preset ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-st-done/15 px-2 text-xs font-medium text-st-done">in use</span>
              ) : (
                <span className="rounded-full bg-st-working/15 px-2 text-xs font-medium text-st-working">switching from {view.name}</span>
              )}
            </p>
            <p className="text-sm text-dim">{view.presets.find((p) => p.id === d.preset)!.summary}</p>
          </div>
        </fieldset>

        <fieldset disabled={off} className="flex flex-col gap-4">
          <legend className="mb-3 text-sm font-semibold">
            Settings
            <span className="mt-0.5 block text-xs font-normal text-dim">Start from {presetName}’s. Picking another preset starts over from its own.</span>
          </legend>

          <Group title="Building tasks" aside={<Switch id="wf-buildTasks" label="Build tasks" on={s.buildTasks} set={(v) => set('buildTasks', v)} disabled={off} />}>
            {s.buildTasks ? (
              <>
                <Setting k="planApproval" reset={back('planApproval')} hint="Plans touching files with named approvers always wait for them." changed={ch('planApproval')} from={presetName}>
                  <select id="wf-planApproval" className={`${INPUT} w-full`} value={s.planApproval} onChange={(e) => set('planApproval', e.target.value as Settings['planApproval'])}>
                    <option value="always">Always wait for you</option>
                    <option value="skip-low-risk">Low-risk plans start on their own</option>
                  </select>
                </Setting>
                <Setting k="screenshots" reset={back('screenshots')} hint="When a change touches the UI, opens the changed screens before the review and sends anything newly cut off back to be fixed. Needs proof.screenshots in the policy." changed={ch('screenshots')} from={presetName} inline>
                  <Switch id="wf-screenshots" on={s.screenshots} set={(v) => set('screenshots', v)} disabled={off} />
                </Setting>
                <Setting k="localCi" reset={back('localCi')} hint="Runs the repo’s own GitHub Actions jobs on this Mac with act before the PR opens. A failing job goes back to be fixed. Needs act installed." changed={ch('localCi')} from={presetName} inline>
                  <Switch id="wf-localCi" on={s.localCi} set={(v) => set('localCi', v)} disabled={off} />
                </Setting>
                <Setting k="fixPrComments" reset={back('fixPrComments')} hint="Check review comments on the factory’s PRs and fix the real ones." changed={ch('fixPrComments')} from={presetName} inline>
                  <Switch id="wf-fixPrComments" on={s.fixPrComments} set={(v) => set('fixPrComments', v)} disabled={off} />
                </Setting>
                {ciRounds}
              </>
            ) : (
              <p className="px-4 py-3 text-sm text-dim">Off: the factory plans and builds nothing from your requests{ch('buildTasks') ? '' : ` in ${presetName}`}.</p>
            )}
          </Group>

          <Group title="Agent review">
            <Setting k="review" reset={back('review')} hint="Who checks the change before the PR." changed={ch('review')} from={presetName}>
              <select id="wf-review" className={`${INPUT} w-full`} value={s.review} onChange={(e) => set('review', e.target.value as Settings['review'])}>
                <option value="single">One reviewer</option>
                <option value="debate">Reviewer and challenger</option>
                <option value="off">Off</option>
              </select>
            </Setting>
            {s.review === 'debate' && (
              <Setting k="challenger" reset={back('challenger')} hint="The agent that argues with the reviewer." changed={ch('challenger')} from={presetName}>
                <select id="wf-challenger" className={`${INPUT} w-full`} value={s.challenger ?? ''} onChange={(e) => set('challenger', (e.target.value || null) as Settings['challenger'])}>
                  <option value="">The other one from the reviewer</option>
                  <option value="claude-code">Claude Code</option>
                  <option value="codex">Codex</option>
                  <option value="opencode">OpenCode</option>
                </select>
              </Setting>
            )}
            {s.review !== 'off' && (
              <>
                <Setting k="blockAt" reset={back('blockAt')} hint="P5 is critical, P1 a nitpick. Findings at or above this block the PR." changed={ch('blockAt')} from={presetName}>
                  <select id="wf-blockAt" className={`${INPUT} w-full`} value={s.blockAt} onChange={(e) => set('blockAt', Number(e.target.value) as Settings['blockAt'])}>
                    <option value={5}>P5 only</option>
                    <option value={4}>P4 and up</option>
                    <option value={3}>P3 and up</option>
                  </select>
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
          </Group>

          <Group title="Pull requests you open">
            <Setting k="reviewOwnPrs" reset={back('reviewOwnPrs')} hint="The factory reviews the pull requests you open yourself too." changed={ch('reviewOwnPrs')} from={presetName} inline>
              <Switch id="wf-reviewOwnPrs" on={s.reviewOwnPrs} set={(v) => set('reviewOwnPrs', v)} disabled={off} />
            </Setting>
            <Setting k="fixOwnPrCi" reset={back('fixOwnPrCi')} hint="When CI fails on a PR you opened, the factory pushes a fix onto your branch, for the rounds set under Fix failing CI. Never anyone else's PR." changed={ch('fixOwnPrCi')} from={presetName} inline>
              <Switch id="wf-fixOwnPrCi" on={s.fixOwnPrCi} set={(v) => set('fixOwnPrCi', v)} disabled={off} />
            </Setting>
            {!s.buildTasks && s.fixOwnPrCi && ciRounds}
          </Group>
          <Group
            title="Models"
            aside={
              ch('models') ? (
                <button type="button" onClick={() => setD(setSetting(d, 'models', base.models))} className="inline-flex items-center gap-1 text-xs text-dim hover:text-ink hover:underline">
                  <RotateCcw aria-hidden className="size-3" />
                  Undo
                </button>
              ) : undefined
            }
          >
            <div className="flex flex-col gap-2 px-4 py-3">
              <div className="flex flex-col gap-0.5">
                <label htmlFor="wf-model-default" className="text-sm font-medium">
                  Default model
                </label>
                <span className="text-xs text-dim">Every step left on Default uses it, if its agent can run it. OpenCode steps need a model chosen here or below.</span>
              </div>
              <ModelPicker
                id="wf-model-default"
                label="Default model"
                value={s.models?.default ?? null}
                choices={defaultChoices(view, s)}
                inherit="Each agent’s own default"
                set={(m) => setD(setModel(d, 'default', m))}
                disabled={off}
              />
            </div>
            {activeSteps(s).map((step: ModelStep) => {
              const info = MODEL_STEPS.find((x) => x.id === step)!;
              const agent = stepAgent(view, s, step);
              const inherited = stepModel({ ...s, models: { default: s.models?.default } }, step, agent);
              const none = agent === 'opencode' ? 'none yet, choose one' : `${AGENT_NAME[agent]}’s own`;
              const inheritName = inherited ? (view.modelChoices[agent].find((c) => c.id === inherited)?.name ?? inherited) : none;
              const own = s.models?.[step] ?? null;
              const changedHere = !same(own ?? undefined, base.models?.[step]);
              return (
                <div key={step} className="flex flex-col gap-2 px-4 py-3">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <label htmlFor={`wf-model-${step}`} className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
                      {info.name}
                      {changedHere && (
                        <span className="inline-flex items-center gap-1 text-xs font-normal text-st-needs">
                          <span aria-hidden className="size-1.5 rounded-full bg-st-needs" />
                          changed
                        </span>
                      )}
                    </label>
                    <span className="text-xs text-dim">
                      {AGENT_NAME[agent]} · {info.hint}
                    </span>
                  </div>
                  <ModelPicker
                    id={`wf-model-${step}`}
                    label={`${info.name} model`}
                    value={own}
                    choices={view.modelChoices[agent]}
                    inherit={`Default (${inheritName})`}
                    set={(m) => setD(setModel(d, step, m))}
                    disabled={off}
                  />
                </div>
              );
            })}
            <p className="px-4 py-3 text-xs text-dim">Tasks keep the models they started with. A model your sign-in cannot use makes that step fail with the agent’s message.</p>
          </Group>
        </fieldset>

        <section aria-labelledby="wf-sum-h" className="flex flex-col gap-2 rounded-lg border border-line bg-raise/50 px-3.5 py-3">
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

      <footer className="sticky bottom-0 flex flex-col gap-2 border-t border-line bg-panel/95 px-5 py-3 backdrop-blur xl:px-6">
        {bad.length > 0 && (
          <ul role="alert" className="flex flex-col gap-0.5 text-sm text-st-stuck">
            {bad.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className="text-sm text-st-stuck">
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
