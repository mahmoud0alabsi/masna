'use client';

// The project's masna.yml entry, editable on an individual deployment, in sections that follow
// the workflow. Edits collect in one form and save together from the bar at the bottom. The engine
// checks every field again.

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { SavedNote, SaveLabel } from './Saving';
import type { SettingsView } from '@api/types.ts';
import { postAction } from '../lib/api';
import { configChanges, configPatch, type Config } from '../lib/configPatch';

const INPUT = 'h-9 rounded-md border border-line bg-raise px-2.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-st-working/40';

export const SETTINGS_SECTIONS = [
  { id: 'general', label: 'General' },
  { id: 'workflow', label: 'Workflow steps' },
  { id: 'gate', label: 'Gate and auto-merge' },
  { id: 'linear', label: 'Linear' },
  { id: 'board', label: 'GitHub board' },
  { id: 'github', label: 'GitHub' },
] as const;
export type SectionId = (typeof SETTINGS_SECTIONS)[number]['id'];

export function SettingsSection({ id, title, children, aside, danger }: { id: string; title: string; children: ReactNode; aside?: ReactNode; danger?: boolean }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className={`scroll-mt-20 max-md:scroll-mt-28 overflow-hidden rounded-xl border bg-panel ${danger ? 'border-st-stuck/40' : 'border-line'}`}>
      <div className={`flex flex-wrap items-baseline justify-between gap-3 border-b px-6 py-3.5 ${danger ? 'border-st-stuck/30 bg-st-stuck/5' : 'border-line bg-raise/40'}`}>
        <h2 id={`${id}-h`} tabIndex={-1} className={`text-base font-semibold outline-none ${danger ? 'text-st-stuck' : 'text-ink'}`}>
          {title}
        </h2>
        {aside && <span className="text-sm text-dim">{aside}</span>}
      </div>
      <div className="flex flex-col divide-y divide-line">{children}</div>
    </section>
  );
}

/** One setting: what it is on the left, the control on the right. */
export function Row({ title, hint, htmlFor, children }: { title: string; hint?: ReactNode; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="grid gap-3 px-6 py-4 md:grid-cols-[17rem_minmax(0,1fr)] md:gap-6">
      <div className="flex flex-col gap-1">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="font-semibold">
            {title}
          </label>
        ) : (
          <span className="font-semibold">{title}</span>
        )}
        {hint && <p className="text-sm text-dim">{hint}</p>}
      </div>
      <div className="flex min-w-0 flex-col items-start gap-2">{children}</div>
    </div>
  );
}

function Switch({ id, on, onChange, label }: { id?: string; on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-11 shrink-0 rounded-full p-0 transition-colors focus-visible:outline-2 focus-visible:outline-st-working ${on ? 'bg-st-done' : 'bg-line'}`}
    >
      <span className={`absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : 'translate-x-0'}`} />
    </button>
  );
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap overflow-hidden rounded-md border border-line">
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`px-3 py-1.5 text-sm ${i > 0 ? 'border-l border-line' : ''} ${value === o.value ? 'bg-raise font-semibold text-ink' : 'text-dim hover:text-ink'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The editable settings, plus read-only blocks the page slots into the matching section
 * (the auto-merge tiers into Gate, the identity into GitHub).
 */
export function ProjectConfig({ data, csrf, onSaved, slots }: { data: SettingsView; csrf: string; onSaved: () => Promise<void>; slots: Partial<Record<SectionId, ReactNode>> }) {
  const [c, setC] = useState<Config>(data.config);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const base = data.config;
  // A save, or a change made from the CLI, comes back as new data: start from it.
  useEffect(() => setC(data.config), [data.config]);

  const changes = configChanges(base, c);
  // The saved note fades with its bar after a few seconds.
  useEffect(() => {
    if (!note?.ok) return;
    const t = setTimeout(() => setNote(null), 6000);
    return () => clearTimeout(t);
  }, [note]);
  const save = async () => {
    setBusy(true);
    const r = await postAction(`/api/projects/${encodeURIComponent(data.project)}/config`, { patch: configPatch(base, c) }, csrf);
    // Keep the bar busy until the saved settings are back, so the old values never flash.
    if (r.ok) await onSaved();
    setBusy(false);
    setNote({ ok: r.ok, text: r.ok ? (r.note ?? 'Saved.') : (r.error ?? 'The factory refused.') });
  };
  const custom = c.agent.baseImage !== null;
  const agent = (a: Partial<Config['agent']>) => setC({ ...c, agent: { ...c.agent, ...a } });
  const enforce = (e: Partial<Config['enforce']>) => setC({ ...c, enforce: { ...c.enforce, ...e } });
  const scope = c.prs ?? data.prScope.scope;

  return (
    <>
      <SettingsSection id="general" title="General">
        <Row
          title="Pull requests"
          htmlFor="cfg-prs"
          hint={
            scope === 'mine'
              ? data.prScope.login
                ? `Only PRs opened by ${data.prScope.login}${data.prScope.bot ? ` or ${data.prScope.bot}` : ''}, and PRs from factory tasks. Anyone else's is left to people.`
                : 'The factory does not know your GitHub login yet, so it works on every PR. Set your GitHub username below, or connect a GitHub App you own.'
              : 'Every PR on the repository, including collaborators’ and bots’ such as Dependabot.'
          }
        >
          <select id="cfg-prs" className={INPUT} value={scope} onChange={(e) => setC({ ...c, prs: e.target.value as 'mine' | 'all' })}>
            <option value="mine">Yours and the factory’s</option>
            <option value="all">Every PR on the repository</option>
          </select>
        </Row>
        <Row
          title="Your GitHub username"
          htmlFor="cfg-login"
          hint="The account you comment and open PRs from on this repository. Masna acts on its comments and the repository owner’s. Empty uses the factory’s."
        >
          <input
            id="cfg-login"
            className={INPUT}
            value={c.githubLogin ?? ''}
            placeholder={data.prScope.login ?? 'GitHub username'}
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => setC({ ...c, githubLogin: e.target.value || null })}
          />
        </Row>
        <Row title="Mode" hint="Observe writes nothing to GitHub. Advisory posts the verdict on each PR. Enforce posts a required check and merges the tiers you switch on.">
          <Segmented
            label="Mode"
            value={c.mode}
            onChange={(v) => setC({ ...c, mode: v })}
            options={[
              { value: 'observe', label: 'Observe' },
              { value: 'advisory', label: 'Advisory' },
              { value: 'enforce', label: 'Enforce' },
            ]}
          />
          {c.mode === 'advisory' && (
            <select aria-label="Post the verdict as" className={INPUT} value={c.advisoryChannel} onChange={(e) => setC({ ...c, advisoryChannel: e.target.value as Config['advisoryChannel'] })}>
              <option value="comment">As one PR comment, edited in place</option>
              <option value="check_run">As a neutral check run (needs the GitHub App)</option>
            </select>
          )}
        </Row>
      </SettingsSection>

      <SettingsSection id="workflow" title="Workflow steps">
        <Row title="Task pipeline" hint="The factory plans, builds and opens PRs for tasks from the dashboard or Linear. You approve each plan before any code is written.">
          <Switch label="Task pipeline" on={c.pipeline} onChange={(v) => setC({ ...c, pipeline: v })} />
        </Row>
        <Row title="Build" htmlFor="cfg-stack" hint="The toolchain the agents and tests run with, and how long one run may take.">
          <div className="flex flex-wrap items-center gap-2">
            <select
              id="cfg-stack"
              aria-label="Toolchain"
              className={INPUT}
              value={custom ? '__custom' : (c.agent.stack ?? 'node')}
              onChange={(e) => agent(e.target.value === '__custom' ? { stack: null, baseImage: c.agent.baseImage ?? '' } : { stack: e.target.value, baseImage: null })}
            >
              {data.stacks.map((s) => (
                <option key={s.name} value={s.name} title={s.tools}>
                  {s.name}
                </option>
              ))}
              <option value="__custom">Your own base image…</option>
            </select>
            <span className="flex items-center gap-1.5 text-sm text-dim">
              <input
                aria-label="Time limit per run, minutes"
                type="number"
                min={1}
                max={240}
                placeholder="20"
                className={`${INPUT} w-20`}
                value={c.agent.timeoutMinutes ?? ''}
                onChange={(e) => agent({ timeoutMinutes: e.target.value ? Number(e.target.value) : null })}
              />
              min
            </span>
          </div>
          {custom && (
            <input aria-label="Base image" className={`${INPUT} code w-full max-w-md`} placeholder="ghcr.io/acme/ci-base:3.2" value={c.agent.baseImage ?? ''} onChange={(e) => agent({ baseImage: e.target.value })} />
          )}
          <p className="text-xs text-dim">
            {custom
              ? 'Pinned to a version tag or @sha256 digest, never :latest, and Debian or Ubuntu based.'
              : `${data.stacks.find((s) => s.name === (c.agent.stack ?? 'node'))?.tools ?? ''}.`}{' '}
            After a toolchain change, build the agents’ image again: Home has a button for it, or run <code className="code">masna agent build-image</code>.
          </p>
          <p className="text-xs text-dim">
            Who plans, builds and reviews, and with which model, is chosen on the{' '}
            <Link href={`/p/${encodeURIComponent(data.project)}/pipeline`} className="underline underline-offset-2 hover:text-ink">
              Workflow page
            </Link>
            .
          </p>
          {c.agent.handSetImage && <p className="text-xs text-st-needs">This project runs the hand-set image {c.agent.handSetImage}. Saving a toolchain here replaces it with one the factory builds.</p>}
        </Row>
        <Row title="Watch main" hint="After a merge, the factory watches the default branch’s CI. If it breaks, the factory can revert its own clear-cut merges, or hand you a revert PR.">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 text-sm text-dim">
              <input
                aria-label="Watch hours"
                type="number"
                min={1}
                max={168}
                placeholder="24"
                className={`${INPUT} w-20`}
                value={c.enforce.revertWatchHours ?? ''}
                onChange={(e) => enforce({ revertWatchHours: e.target.value ? Number(e.target.value) : null })}
              />
              hours
            </span>
            <Segmented
              label="When main breaks"
              value={c.enforce.revert ?? 'auto'}
              onChange={(v) => enforce({ revert: v })}
              options={[
                { value: 'auto', label: 'Revert for me' },
                { value: 'ask', label: 'Open a revert PR' },
                { value: 'off', label: 'Don’t watch' },
              ]}
            />
          </div>
        </Row>
        <Row title="Unprotected branch" hint="Testing only: push even though the default branch is not protected. Every such push is recorded.">
          <Switch label="Allow pushing to an unprotected branch" on={c.allowUnprotectedBranch} onChange={(v) => setC({ ...c, allowUnprotectedBranch: v })} />
        </Row>
      </SettingsSection>

      <SettingsSection id="gate" title="Gate and auto-merge">
        {slots.gate}
        <Row title="Merges as" htmlFor="cfg-ident" hint="The factory’s bot (its GitHub App) is recommended: GitHub then lets only the bot post a passing gate check.">
          <select id="cfg-ident" className={INPUT} value={c.enforce.identity} onChange={(e) => enforce({ identity: e.target.value as 'app' | 'token' })}>
            <option value="app">The factory’s bot</option>
            <option value="token">A token in an environment variable</option>
          </select>
          {c.enforce.identity === 'token' && (
            <input aria-label="Token variable" className={`${INPUT} code`} placeholder="MY_MERGE_TOKEN" value={c.enforce.tokenEnv ?? ''} onChange={(e) => enforce({ tokenEnv: e.target.value })} />
          )}
        </Row>
        <Row title="Style" hint="Gate: GitHub requires only the factory’s check, and the factory merges. Reviews: GitHub’s required approvals stay on, and the factory turns on GitHub auto-merge.">
          <Segmented
            label="Style"
            value={c.enforce.style ?? 'gate'}
            onChange={(v) => enforce({ style: v })}
            options={[
              { value: 'gate', label: 'The factory merges' },
              { value: 'reviews', label: 'GitHub auto-merge' },
            ]}
          />
        </Row>
        <Row title="Merge method">
          <Segmented
            label="Merge method"
            value={c.enforce.mergeMethod ?? 'squash'}
            onChange={(v) => enforce({ mergeMethod: v })}
            options={[
              { value: 'squash', label: 'Squash' },
              { value: 'merge', label: 'Merge commit' },
              { value: 'rebase', label: 'Rebase' },
            ]}
          />
        </Row>
        <Row
          title="Delete branch after merge"
          hint="Masna deletes a PR’s branch once it merges, however it merged. Each PR can keep its branch, or ask for this, from its page. Forks, protected branches and branches other PRs use are always kept."
        >
          <Switch id="cfg-delete-branch" label="Delete branch after merge" on={c.deleteBranch} onChange={(v) => setC({ ...c, deleteBranch: v })} />
          {data.repoDeletesBranches && (
            <p className="text-xs text-st-needs">
              GitHub already deletes every merged branch on this repository (Settings, General, “Automatically delete head branches”), so “Keep it” on a PR has no effect. Turn that off on GitHub to let Masna decide per PR.
            </p>
          )}
        </Row>
        <Row title="CI that must pass" htmlFor="cfg-ci" hint="Check names as GitHub shows them, separated by commas.">
          <input
            id="cfg-ci"
            className={`${INPUT} code w-full max-w-md`}
            value={c.enforce.ciChecks.join(', ')}
            onChange={(e) => enforce({ ciChecks: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })}
          />
        </Row>
      </SettingsSection>

      <SettingsSection id="linear" title="Linear">
        <Row title="Use Linear" hint="Only issues with the label become tasks; others are left alone. Each task’s status follows in Linear, and removing the label stops the task.">
          <Switch label="Use Linear" on={c.linear !== null} onChange={(v) => setC({ ...c, linear: v ? (base.linear ?? { team: '', label: 'masna', project: null, apiKeyEnv: 'LINEAR_API_KEY' }) : null, ...(v ? { board: null } : {}) })} />
        </Row>
        {c.linear && (
          <Row title="Where tasks come from" hint="The team key, the label that turns an issue into a task, and optionally one Linear project.">
            <div className="flex flex-wrap gap-2">
              <input aria-label="Team key" className={`${INPUT} w-24`} placeholder="ENG" value={c.linear.team} onChange={(e) => setC({ ...c, linear: { ...c.linear!, team: e.target.value } })} />
              <input aria-label="Label" className={`${INPUT} w-32`} value={c.linear.label} onChange={(e) => setC({ ...c, linear: { ...c.linear!, label: e.target.value } })} />
              <input aria-label="Project (optional)" placeholder="Project (optional)" className={`${INPUT} w-48`} value={c.linear.project ?? ''} onChange={(e) => setC({ ...c, linear: { ...c.linear!, project: e.target.value || null } })} />
            </div>
          </Row>
        )}
        {c.linear && (
          <Row title="API key variable" htmlFor="cfg-lin-key" hint="The name of the environment variable that holds your Linear key, never the key.">
            <input id="cfg-lin-key" className={`${INPUT} code`} value={c.linear.apiKeyEnv} onChange={(e) => setC({ ...c, linear: { ...c.linear!, apiKeyEnv: e.target.value } })} />
          </Row>
        )}
      </SettingsSection>

      <SettingsSection id="board" title="GitHub board">
        <Row title="Use a GitHub board" hint={`Cards moved to “Ready for Masna” become tasks, and each card follows its task across the board. ${c.linear ? 'Turn Linear off first: a project takes tasks from one of them.' : ''}`}>
          <Switch label="Use a GitHub board" on={c.board !== null} onChange={(v) => setC({ ...c, board: v ? (base.board ?? { url: '', tokenEnv: 'MASNA_BOARD_TOKEN' }) : null, ...(v ? { linear: null } : {}) })} />
        </Row>
        {c.board && (
          <Row title="Board address" htmlFor="cfg-board-url" hint="Open the board on GitHub and copy its address.">
            <input id="cfg-board-url" className={`${INPUT} w-full max-w-md`} placeholder="https://github.com/users/you/projects/1" value={c.board.url} onChange={(e) => setC({ ...c, board: { ...c.board!, url: e.target.value } })} />
          </Row>
        )}
        {c.board && (
          <Row title="Token variable" htmlFor="cfg-board-key" hint="The name of the environment variable that holds a classic GitHub token with the project scope, never the token.">
            <input id="cfg-board-key" className={`${INPUT} code`} value={c.board.tokenEnv} onChange={(e) => setC({ ...c, board: { ...c.board!, tokenEnv: e.target.value } })} />
          </Row>
        )}
      </SettingsSection>

      <SettingsSection id="github" title="GitHub">
        {slots.github}
      </SettingsSection>

      {(changes.length > 0 || note) && (
        <div role="region" aria-label="Unsaved changes" className="sticky bottom-4 z-20 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel px-5 py-3 shadow-lg">
          {busy ? (
            <p className="min-w-0 flex-1 text-sm text-dim" role="status">
              Saving to masna.yml…
            </p>
          ) : changes.length === 0 && note?.ok ? (
            <SavedNote text={note.text} className="min-w-0 flex-1" />
          ) : (
            <p className={`min-w-0 flex-1 text-sm ${note && !changes.length ? 'text-st-stuck' : ''}`} role="status">
              {changes.length > 0 ? `${changes.length} unsaved change${changes.length === 1 ? '' : 's'}: ${changes.join('; ')}` : note?.text}
            </p>
          )}
          {note && !note.ok && changes.length > 0 && <p className="basis-full text-sm text-st-stuck">{note.text}</p>}
          {changes.length > 0 && (
            <>
              <button type="button" disabled={busy} onClick={() => { setC(base); setNote(null); }} className="rounded-md border border-line bg-panel px-3 py-1.5 text-sm font-medium hover:bg-raise disabled:opacity-50">
                Discard
              </button>
              <button type="button" disabled={busy} onClick={save} className="rounded-md bg-ink px-3 py-1.5 text-sm font-semibold text-bg hover:opacity-90 disabled:opacity-50">
                <SaveLabel busy={busy} idle="Save changes" />
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}
