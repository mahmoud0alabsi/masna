'use client';

// The project's masna.yml entry, editable on an individual deployment, in the sections of the
// Settings page: General, Gate and auto-merge, After merge, then the project's connections. Edits collect in one form and save together from the bar at the bottom. The engine
// checks every field again.

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { SavedNote, SaveLabel } from './Saving';
import type { SettingsView } from '@api/types.ts';
import { postAction } from '../lib/api';
import { configChanges, configPatch, type Config } from '../lib/configPatch';
import { Seg, type SegOption } from './Seg';

// Fields sit on a sunk section card, so they take the panel colour to stand out from it.
const INPUT = 'h-8 rounded-md border border-line-2 bg-panel px-2.5 text-[13px]';

/** A project's own sections, then its connections, in the order the page shows them. */
export const PROJECT_SECTIONS = [
  { id: 'general', label: 'General' },
  { id: 'gate', label: 'Gate and auto-merge' },
  { id: 'after', label: 'After merge' },
] as const;
export const CONNECTION_SECTIONS = [
  { id: 'github', label: 'GitHub bot' },
  { id: 'linear', label: 'Linear' },
  { id: 'board', label: 'GitHub board' },
] as const;
/** Read-only blocks the page puts into the sections: the tiers into Gate, the summary row into General, and so on. */
export type SlotId = 'gate' | 'stop' | 'after' | 'github' | 'connections';

export function SettingsSection({ id, title, children, aside, danger }: { id: string; title: string; children: ReactNode; aside?: ReactNode; danger?: boolean }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className={`scroll-mt-28 overflow-hidden rounded-xl bg-sunk ring-1 ring-inset md:scroll-mt-6 ${danger ? 'ring-bad/40' : 'ring-line'}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 pt-3.5 pb-2.5">
        <h2 id={`${id}-h`} tabIndex={-1} className={`text-[13px] font-[550] outline-none ${danger ? 'text-bad' : 'text-ink'}`}>
          {title}
        </h2>
        {aside && <span className="text-xs text-dim">{aside}</span>}
      </div>
      {/* Every part starts with a hairline, so the first one also rules off the heading. */}
      <div className={`flex flex-col [&>*]:border-t ${danger ? '[&>*]:border-bad/30' : '[&>*]:border-line'}`}>{children}</div>
    </section>
  );
}

/**
 * One setting: what it is on the left, the control at the right end. `wide` puts a control that
 * needs the room (several fields, or a note under them) on its own line below.
 */
export function Row({ id, title, hint, htmlFor, wide, children }: { id?: string; title: string; hint?: ReactNode; htmlFor?: string; wide?: boolean; children: ReactNode }) {
  return (
    <div id={id} className={`flex scroll-mt-28 px-4 py-3 text-[13px] md:scroll-mt-6 ${wide ? 'flex-col gap-2.5' : 'flex-wrap items-center justify-between gap-x-5 gap-y-2.5'}`}>
      <div className={`flex min-w-0 flex-col gap-0.5 ${wide ? '' : 'flex-1 basis-56'}`}>
        {htmlFor ? (
          <label htmlFor={htmlFor} className="font-medium">
            {title}
          </label>
        ) : (
          <span className="font-medium">{title}</span>
        )}
        {hint && <p className="max-w-[46ch] text-dim">{hint}</p>}
      </div>
      <div className={`flex max-w-full min-w-0 flex-col gap-2 ${wide ? 'items-start' : 'items-start sm:items-end'}`}>{children}</div>
    </div>
  );
}

export function Switch({ id, on, onChange, label }: { id?: string; on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`sf-tap relative h-6 w-11 shrink-0 rounded-full p-0 transition-colors focus-visible:outline-2 focus-visible:outline-main ${on ? 'bg-ok' : 'bg-faint'}`}
    >
      <span className={`absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : 'translate-x-0'}`} />
    </button>
  );
}

function Segmented<T extends string>(props: { value: T; options: SegOption<T>[]; onChange: (v: T) => void; label: string }) {
  return <Seg role="radiogroup" {...props} />;
}

/**
 * The editable settings, plus read-only blocks the page slots into the matching section
 * (the auto-merge tiers into Gate, the identity into GitHub bot, recent reverts into After merge).
 */
export function ProjectConfig({ data, csrf, onSaved, slots }: { data: SettingsView; csrf: string; onSaved: () => Promise<void>; slots: Partial<Record<SlotId, ReactNode>> }) {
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
    setNote({ ok: r.ok, text: r.ok ? (r.note ?? 'Saved.') : (r.error ?? 'Masna refused.') });
  };
  const custom = c.agent.baseImage !== null;
  const agent = (a: Partial<Config['agent']>) => setC({ ...c, agent: { ...c.agent, ...a } });
  const enforce = (e: Partial<Config['enforce']>) => setC({ ...c, enforce: { ...c.enforce, ...e } });
  const scope = c.prs ?? data.prScope.scope;

  return (
    <>
      <SettingsSection id="general" title="General">
        <Row title="How much Masna may do" hint="Watch only, comment on each PR, or merge what your rules allow.">
          <Segmented
            label="How much Masna may do"
            value={c.mode}
            onChange={(v) => setC({ ...c, mode: v })}
            options={[
              { value: 'observe', label: 'Observe' },
              { value: 'advisory', label: 'Advise' },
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
        <Row
          title="Which pull requests"
          hint={
            scope === 'mine'
              ? data.prScope.login
                ? `Only PRs opened by ${data.prScope.login}${data.prScope.bot ? ` or ${data.prScope.bot}` : ''}, and PRs from Masna’s tasks. Anyone else's is left to people.`
                : 'Masna does not know your GitHub login yet, so it works on every PR. Set your GitHub username below, or connect a GitHub App you own.'
              : 'Every PR on the repository, including collaborators’ and bots’ such as Dependabot.'
          }
        >
          <Segmented
            label="Which pull requests"
            value={scope}
            onChange={(v) => setC({ ...c, prs: v })}
            options={[
              { value: 'mine', label: 'Yours and Masna’s' },
              { value: 'all', label: 'Every pull request' },
            ]}
          />
        </Row>
        <Row
          title="Your GitHub username"
          htmlFor="cfg-login"
          hint="The account you comment and open PRs from on this repository. Masna acts on its comments and the repository owner’s. Empty uses Masna’s."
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
        <Row id="workflow" title="Task pipeline" hint="Masna plans, builds and opens PRs for tasks from the dashboard or Linear. You approve each plan before any code is written.">
          <Switch label="Task pipeline" on={c.pipeline} onChange={(v) => setC({ ...c, pipeline: v })} />
        </Row>
        <Row wide title="Build" htmlFor="cfg-stack" hint="The toolchain the agents and tests run with, and how long one run may take.">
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
            <span className="flex items-center gap-1.5 text-[13px] text-dim">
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
            <Link href={`/p/${encodeURIComponent(data.project)}/workflow`} className="underline underline-offset-2 hover:text-ink">
              Workflow page
            </Link>
            .
          </p>
          {c.agent.handSetImage && <p className="text-xs text-you">This project runs the hand-set image {c.agent.handSetImage}. Saving a toolchain here replaces it with one Masna builds.</p>}
        </Row>
        <Row title="Unprotected branch" hint="Testing only: push even though the default branch is not protected. Every such push is recorded.">
          <Switch label="Allow pushing to an unprotected branch" on={c.allowUnprotectedBranch} onChange={(v) => setC({ ...c, allowUnprotectedBranch: v })} />
        </Row>
        {slots.connections}
      </SettingsSection>

      <SettingsSection id="gate" title="Gate and auto-merge">
        {slots.gate}
        <Row title="Merges as" htmlFor="cfg-ident" hint="Masna’s bot (its GitHub App) is recommended: GitHub then lets only the bot post a passing gate check.">
          <select id="cfg-ident" className={INPUT} value={c.enforce.identity} onChange={(e) => enforce({ identity: e.target.value as 'app' | 'token' })}>
            <option value="app">Masna’s bot</option>
            <option value="token">A token in an environment variable</option>
          </select>
          {c.enforce.identity === 'token' && (
            <input aria-label="Token variable" className={`${INPUT} code`} placeholder="MY_MERGE_TOKEN" value={c.enforce.tokenEnv ?? ''} onChange={(e) => enforce({ tokenEnv: e.target.value })} />
          )}
        </Row>
        <Row title="Style" hint="Gate: GitHub requires only Masna’s check, and Masna merges. Reviews: GitHub’s required approvals stay on, and Masna turns on GitHub auto-merge.">
          <Segmented
            label="Style"
            value={c.enforce.style ?? 'gate'}
            onChange={(v) => enforce({ style: v })}
            options={[
              { value: 'gate', label: 'Masna merges' },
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
        <Row title="CI that must pass" htmlFor="cfg-ci" hint="Check names as GitHub shows them, separated by commas.">
          <input
            id="cfg-ci"
            className={`${INPUT} code w-full max-w-md`}
            value={c.enforce.ciChecks.join(', ')}
            onChange={(e) => enforce({ ciChecks: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })}
          />
        </Row>
        {slots.stop}
      </SettingsSection>

      <SettingsSection id="after" title="After merge">
        <Row wide title="Watch main" hint="After a merge, Masna watches the default branch’s CI. If it breaks, Masna can revert its own clear-cut merges, or hand you a revert PR.">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 text-[13px] text-dim">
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
        <Row
          title="Delete branch after merge"
          hint="Masna deletes a PR’s branch once it merges, however it merged. Each PR can keep its branch, or ask for this, from its page. Forks, protected branches and branches other PRs use are always kept."
        >
          <Switch id="cfg-delete-branch" label="Delete branch after merge" on={c.deleteBranch} onChange={(v) => setC({ ...c, deleteBranch: v })} />
          {data.repoDeletesBranches && (
            <p className="text-xs text-you">
              GitHub already deletes every merged branch on this repository (Settings, General, “Automatically delete head branches”), so “Keep it” on a PR has no effect. Turn that off on GitHub to let Masna decide per PR.
            </p>
          )}
        </Row>
        {slots.after}
      </SettingsSection>

      <SettingsSection id="github" title="GitHub bot" aside="Connections">
        {slots.github}
      </SettingsSection>

      <SettingsSection id="linear" title="Linear" aside="Connections">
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

      <SettingsSection id="board" title="GitHub board" aside="Connections">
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

      {(changes.length > 0 || note) && (
        <div role="region" aria-label="Unsaved changes" className="sticky bottom-4 z-20 flex flex-wrap items-center gap-3 rounded-xl bg-panel px-5 py-3 shadow-pop">
          {busy ? (
            <p className="min-w-0 flex-1 text-[13px] text-dim" role="status">
              Saving to masna.yml…
            </p>
          ) : changes.length === 0 && note?.ok ? (
            <SavedNote text={note.text} className="min-w-0 flex-1" />
          ) : (
            <p className={`min-w-0 flex-1 text-[13px] ${note && !changes.length ? 'text-bad' : ''}`} role="status">
              {changes.length > 0 ? `${changes.length} unsaved change${changes.length === 1 ? '' : 's'}: ${changes.join('; ')}` : note?.text}
            </p>
          )}
          {note && !note.ok && changes.length > 0 && <p className="basis-full text-[13px] text-bad">{note.text}</p>}
          {changes.length > 0 && (
            <>
              <button type="button" disabled={busy} onClick={() => { setC(base); setNote(null); }} className="rounded-md border border-line-2 bg-panel px-3 py-1.5 text-[13px] font-medium hover:bg-line disabled:opacity-50">
                Discard
              </button>
              <button type="button" disabled={busy} onClick={save} className="rounded-md bg-main px-3 py-1.5 text-[13px] font-medium text-on-main hover:opacity-90 disabled:opacity-50">
                <SaveLabel busy={busy} idle="Save changes" />
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}
