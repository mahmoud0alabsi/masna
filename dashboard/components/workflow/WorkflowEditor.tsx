'use client';

// The project's workflow preset and settings, above the graph. Closed, it names the preset and what a
// task goes through; open, it lets you pick a preset and change single settings. While tasks are on
// their way to a PR the workflow is locked, and the editor says which tasks hold it.

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import type { WorkflowView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import {
  customized, dirty, draftOf, LATER, pickPreset, problems, setSetting, summaryLine, workflowPatch,
  type Draft, type SettingKey, type Settings,
} from '../../lib/workflowEdit';
import { useSession } from '../LiveProvider';

const INPUT = 'h-8 rounded-md border border-line bg-raise px-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-st-working/40 disabled:opacity-50';
const BTN = 'h-8 rounded-md border border-line px-3 text-sm font-medium hover:bg-raise disabled:pointer-events-none disabled:opacity-50';
const PRIMARY = 'h-8 rounded-md bg-st-working px-3 text-sm font-medium text-on-accent hover:opacity-90 disabled:pointer-events-none disabled:opacity-50';

const LABEL: Record<SettingKey, string> = {
  buildTasks: 'Build tasks', planApproval: 'Plan approval', review: 'Review', challenger: 'Challenger', fixRounds: 'Fix rounds',
  blockAt: 'Blocks at', screenshots: 'Screenshots', fixPrComments: 'Fix PR comments', reviewOwnPrs: 'Review your own PRs', maxReviewLines: 'Too big to review',
};

function Switch({ id, on, set, disabled }: { id: string; on: boolean; set: (v: boolean) => void; disabled: boolean }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => set(!on)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? 'bg-st-done' : 'bg-line'}`}
    >
      <span aria-hidden className={`absolute top-0.5 size-4 rounded-full bg-panel transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  );
}

function Row({ k, hint, children, changed }: { k: SettingKey; hint: string; children: ReactNode; changed: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 border-t border-line py-2.5 first:border-t-0">
      <div className="flex min-w-0 flex-col">
        <label htmlFor={`wf-${k}`} className="text-sm font-medium">
          {LABEL[k]}
          {changed && <span className="ml-2 text-xs font-normal text-st-needs">changed</span>}
        </label>
        <span className="text-xs text-dim">{hint}</span>
        {LATER[k] && <span className="text-xs text-dim italic">{LATER[k]}</span>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** `onDraft` gets the settings being edited while they differ from the saved ones (null otherwise), so the graph can preview them. */
export function WorkflowEditor({ view, project, onSaved, onDraft }: { view: WorkflowView; project: string; onSaved: () => void; onDraft?: (s: Settings | null) => void }) {
  const { session } = useSession();
  const [open, setOpen] = useState(false);
  const [d, setD] = useState<Draft>(() => draftOf(view));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  // A save, or a change from the CLI, comes back as new data: start from it.
  useEffect(() => setD(draftOf(view)), [view.hash]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = open && dirty(view, d);
  useEffect(() => onDraft?.(changed ? d.settings : null), [changed, d, onDraft]);

  const locked = view.lockedBy.length > 0;
  const canEdit = view.editable && Boolean(session?.can?.config);
  const off = locked || !canEdit || busy;
  const s = d.settings;
  const changedKeys = customized(view, d);
  const bad = problems(s);
  const set = <K extends SettingKey>(k: K, v: Settings[K]) => setD(setSetting(d, k, v));
  const presetName = view.presets.find((p) => p.id === d.preset)!.name;
  const tasksOff = !s.buildTasks;

  const save = async () => {
    if (!session) return;
    setBusy(true);
    const r = await postAction(`/api/projects/${encodeURIComponent(project)}/config`, { patch: workflowPatch(view, d) }, session.csrf);
    setBusy(false);
    setNote({ ok: r.ok, text: r.ok ? (r.note ?? 'Saved.') : (r.error ?? 'The factory refused.') });
    if (r.ok) {
      onSaved();
      setOpen(false);
    }
  };

  return (
    <section aria-labelledby="wf-edit-h" className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="wf-edit-h" className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            Preset: {view.name}
            {view.customized.length > 0 && (
              <span className="rounded-full border border-st-needs/60 px-2 text-xs font-normal text-st-needs">
                customized: {view.customized.map((k) => LABEL[k].toLowerCase()).join(', ')}
              </span>
            )}
            {locked && <span className="rounded-full border border-line px-2 text-xs font-normal text-dim">locked while tasks run</span>}
          </h2>
          <p className="text-sm text-dim">{summaryLine(view.settings)}</p>
        </div>
        {!open && (
          <button type="button" className={BTN} onClick={() => (setNote(null), setOpen(true))} disabled={!canEdit}>
            {canEdit ? 'Change' : 'Read only'}
          </button>
        )}
      </div>

      {note && !open && (
        <p role="status" className={`text-sm ${note.ok ? 'text-st-done' : 'text-st-stuck'}`}>
          {note.text}
        </p>
      )}

      {open && (
        <div className="flex flex-col gap-4">
          {locked && (
            <div role="alert" className="rounded-md border border-st-needs/50 bg-raise px-3 py-2 text-sm">
              <p className="font-medium">The workflow can’t change while tasks are on their way to a pull request.</p>
              <p className="text-dim">Let these reach a PR, or cancel them, then change it. Tasks with an open PR keep the workflow they started with.</p>
              <ul className="mt-1.5 flex flex-col gap-0.5">
                {view.lockedBy.map((t) => (
                  <li key={t.id}>
                    <Link href={`/p/${encodeURIComponent(project)}/tasks/${t.id}`} className="text-st-working underline underline-offset-2">
                      #{t.id} {t.title}
                    </Link>{' '}
                    <span className="text-dim">({t.state.replace('_', ' ')})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <fieldset className="flex flex-col gap-2" disabled={off}>
            <legend className="mb-2 text-xs font-medium tracking-wide text-dim uppercase">Preset</legend>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {view.presets.map((p) => {
                const on = p.id === d.preset;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setD(pickPreset(view, p.id))}
                    className={`flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors disabled:opacity-50 ${on ? 'border-st-working bg-raise ring-1 ring-st-working' : 'border-line hover:bg-raise'}`}
                  >
                    <span className="text-sm font-semibold">{p.name}</span>
                    <span className="text-xs text-dim">{p.summary}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <fieldset disabled={off} className="flex flex-col">
            <legend className="mb-1 text-xs font-medium tracking-wide text-dim uppercase">
              Settings on top of {presetName}
            </legend>
            <Row k="buildTasks" hint="Plan, build and open PRs from your requests." changed={changedKeys.includes('buildTasks')}>
              <Switch id="wf-buildTasks" on={s.buildTasks} set={(v) => set('buildTasks', v)} disabled={off} />
            </Row>
            {!tasksOff && (
              <>
                <Row k="planApproval" hint="Plans touching files with named approvers always wait for them." changed={changedKeys.includes('planApproval')}>
                  <select id="wf-planApproval" className={INPUT} value={s.planApproval} onChange={(e) => set('planApproval', e.target.value as Settings['planApproval'])}>
                    <option value="always">Always wait for you</option>
                    <option value="skip-low-risk">Low-risk plans start on their own</option>
                  </select>
                </Row>
                <Row k="review" hint="Who checks the change before the PR." changed={changedKeys.includes('review')}>
                  <select id="wf-review" className={INPUT} value={s.review} onChange={(e) => set('review', e.target.value as Settings['review'])}>
                    <option value="single">One reviewer</option>
                    <option value="debate">Reviewer and challenger</option>
                    <option value="off">Off</option>
                  </select>
                </Row>
                {s.review === 'debate' && (
                  <Row k="challenger" hint="The agent that argues with the reviewer." changed={changedKeys.includes('challenger')}>
                    <select id="wf-challenger" className={INPUT} value={s.challenger ?? ''} onChange={(e) => set('challenger', (e.target.value || null) as Settings['challenger'])}>
                      <option value="">The other one from the reviewer</option>
                      <option value="claude-code">Claude Code</option>
                      <option value="codex">Codex</option>
                    </select>
                  </Row>
                )}
                <Row k="fixRounds" hint="After these, a blocking review waits for you. Retry gives as many again." changed={changedKeys.includes('fixRounds')}>
                  <input
                    id="wf-fixRounds"
                    type="number"
                    min={0}
                    max={5}
                    className={`${INPUT} w-16`}
                    value={s.fixRounds}
                    onChange={(e) => set('fixRounds', Math.max(0, Math.min(5, Math.round(Number(e.target.value) || 0))))}
                  />
                </Row>
                <Row k="blockAt" hint="P5 is critical, P1 a nitpick. Findings at or above this block the PR." changed={changedKeys.includes('blockAt')}>
                  <select id="wf-blockAt" className={INPUT} value={s.blockAt} onChange={(e) => set('blockAt', Number(e.target.value) as Settings['blockAt'])}>
                    <option value={5}>P5 only</option>
                    <option value={4}>P4 and up</option>
                    <option value={3}>P3 and up</option>
                  </select>
                </Row>
                <Row k="maxReviewLines" hint="Bigger changes skip the agent review and open as a draft PR for you. Empty means no limit." changed={changedKeys.includes('maxReviewLines')}>
                  <input
                    id="wf-maxReviewLines"
                    type="number"
                    min={1}
                    placeholder="no limit"
                    className={`${INPUT} w-24`}
                    value={s.maxReviewLines ?? ''}
                    onChange={(e) => {
                      const n = Math.round(Number(e.target.value));
                      set('maxReviewLines', e.target.value === '' || !(n >= 1) ? null : Math.min(n, 100000));
                    }}
                  />
                </Row>
                <Row k="screenshots" hint="Before and after, when the change touches the UI and the policy sets them up." changed={changedKeys.includes('screenshots')}>
                  <Switch id="wf-screenshots" on={s.screenshots} set={(v) => set('screenshots', v)} disabled={off} />
                </Row>
                <Row k="fixPrComments" hint="Check review comments on the factory’s PRs and fix the real ones." changed={changedKeys.includes('fixPrComments')}>
                  <Switch id="wf-fixPrComments" on={s.fixPrComments} set={(v) => set('fixPrComments', v)} disabled={off} />
                </Row>
              </>
            )}
            <Row k="reviewOwnPrs" hint="Review the pull requests you open yourself too." changed={changedKeys.includes('reviewOwnPrs')}>
              <Switch id="wf-reviewOwnPrs" on={s.reviewOwnPrs} set={(v) => set('reviewOwnPrs', v)} disabled={off} />
            </Row>
          </fieldset>

          <div className="rounded-md border border-line bg-raise px-3 py-2 text-sm">
            <p className="font-medium">A task here: {summaryLine(s)}</p>
            <p className="mt-0.5 text-xs text-dim">
              Always on, in every workflow: the gate judges every PR, only what passes merges, high-risk and owned paths need a person, and merges are watched.
            </p>
          </div>

          {bad.length > 0 && (
            <ul role="alert" className="text-sm text-st-stuck">
              {bad.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          )}
          {note && (
            <p role="status" className={`text-sm ${note.ok ? 'text-st-done' : 'text-st-stuck'}`}>
              {note.text}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={PRIMARY} onClick={save} disabled={off || !dirty(view, d) || bad.length > 0}>
              {busy ? 'Saving…' : 'Save workflow'}
            </button>
            <button type="button" className={BTN} onClick={() => setD(pickPreset(view, d.preset))} disabled={off || changedKeys.length === 0}>
              Reset to {presetName}
            </button>
            <button type="button" className={BTN} onClick={() => (setD(draftOf(view)), setNote(null), setOpen(false))} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
