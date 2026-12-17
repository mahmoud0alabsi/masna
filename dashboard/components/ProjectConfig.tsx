'use client';

// The project's factory.yml entry, editable on an individual deployment. Each section saves
// on its own, so a mistake in one never blocks another. The engine checks every field again.

import { useEffect, useState, type ReactNode } from 'react';
import type { SettingsView } from '@api/types.ts';
import { postAction } from '../lib/api';

type Config = SettingsView['config'];

const CARD = 'flex flex-col gap-3 rounded-lg border border-line bg-panel p-4';
const H2 = 'text-sm font-semibold';
const BTN = 'rounded-md border border-line px-3 py-1.5 text-sm hover:bg-raise disabled:opacity-50';
const INPUT = 'w-full rounded-md border border-line bg-bg px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-st-run/40';

function Field({ label, hint, id, children }: { label: string; hint?: string; id: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[11rem_1fr] sm:items-start">
      <label htmlFor={id} className="pt-1.5 text-sm font-medium">
        {label}
      </label>
      <div className="flex flex-col gap-1">
        {children}
        {hint && <p className="text-xs text-dim">{hint}</p>}
      </div>
    </div>
  );
}

function Section({ title, id, children, dirty, busy, onSave, onReset }: { title: string; id: string; children: ReactNode; dirty: boolean; busy: boolean; onSave: () => void; onReset: () => void }) {
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className={H2}>
        {title}
      </h2>
      {children}
      <div className="flex gap-2">
        <button type="button" className={`${BTN} border-st-run text-st-run`} disabled={!dirty || busy} onClick={onSave}>
          Save
        </button>
        {dirty && (
          <button type="button" className={BTN} disabled={busy} onClick={onReset}>
            Undo changes
          </button>
        )}
      </div>
    </section>
  );
}

export function ProjectConfig({ data, csrf, onSaved }: { data: SettingsView; csrf: string; onSaved: () => void }) {
  const [c, setC] = useState<Config>(data.config);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const base = data.config;
  // A save, or a change made from the CLI, comes back as new data: start from it.
  useEffect(() => setC(data.config), [data.config]);

  const save = async (patch: object) => {
    setBusy(true);
    const r = await postAction(`/api/projects/${encodeURIComponent(data.project)}/config`, { patch }, csrf);
    setBusy(false);
    setNote({ ok: r.ok, text: r.ok ? (r.note ?? 'Saved.') : (r.error ?? 'The factory refused.') });
    if (r.ok) onSaved();
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const custom = c.agent.baseImage !== null;

  return (
    <>
      {note && (
        <p role="status" className={`text-sm ${note.ok ? 'text-dim' : 'text-st-stuck'}`}>
          {note.text}
        </p>
      )}

      <Section
        title="How the gate acts"
        id="cfg-mode"
        busy={busy}
        dirty={!same([c.mode, c.advisoryChannel, c.prs], [base.mode, base.advisoryChannel, base.prs])}
        onReset={() => setC({ ...c, mode: base.mode, advisoryChannel: base.advisoryChannel, prs: base.prs })}
        onSave={() => save({ mode: c.mode, advisoryChannel: c.advisoryChannel, prs: c.prs })}
      >
        <Field
          label="Pull requests"
          id="cfg-prs"
          hint={
            (c.prs ?? data.prScope.scope) === 'mine'
              ? data.prScope.login
                ? `Only PRs opened by ${data.prScope.login}${data.prScope.bot ? ` or ${data.prScope.bot}` : ''}, and PRs from factory tasks. Anyone else's is left to people: nothing is judged or posted, and in enforce mode its required check says a person decides.`
                : 'The factory does not know your GitHub login yet, so it works on every PR. Set github_login in factory.yml, or connect a GitHub App you own.'
              : 'Every PR on the repository, including collaborators\u2019 and bots\u2019 such as Dependabot.'
          }
        >
          <select id="cfg-prs" className={INPUT} value={c.prs ?? data.prScope.scope} onChange={(e) => setC({ ...c, prs: e.target.value as 'mine' | 'all' })}>
            <option value="mine">Yours and the factory&rsquo;s</option>
            <option value="all">Every PR on the repository</option>
          </select>
        </Field>
        <Field label="Mode" id="cfg-mode-sel" hint="Observe writes nothing to GitHub. Advisory posts the verdict on each PR. Enforce posts a required check and merges the tiers you switch on.">
          <select id="cfg-mode-sel" className={INPUT} value={c.mode} onChange={(e) => setC({ ...c, mode: e.target.value as Config['mode'] })}>
            <option value="observe">Observe</option>
            <option value="advisory">Advisory</option>
            <option value="enforce">Enforce</option>
          </select>
        </Field>
        {c.mode === 'advisory' && (
          <Field label="Post the verdict as" id="cfg-chan">
            <select id="cfg-chan" className={INPUT} value={c.advisoryChannel} onChange={(e) => setC({ ...c, advisoryChannel: e.target.value as Config['advisoryChannel'] })}>
              <option value="comment">One PR comment, edited in place</option>
              <option value="check_run">A neutral check run (needs the GitHub App)</option>
            </select>
          </Field>
        )}
      </Section>

      <Section
        title="Task pipeline and agents"
        id="cfg-pipe"
        busy={busy}
        dirty={!same([c.pipeline, c.allowUnprotectedBranch, c.agent], [base.pipeline, base.allowUnprotectedBranch, base.agent])}
        onReset={() => setC({ ...c, pipeline: base.pipeline, allowUnprotectedBranch: base.allowUnprotectedBranch, agent: base.agent })}
        onSave={() =>
          save({
            pipeline: c.pipeline,
            allowUnprotectedBranch: c.allowUnprotectedBranch,
            agent: {
              ...(same([c.agent.stack, c.agent.baseImage], [base.agent.stack, base.agent.baseImage]) ? {} : { stack: c.agent.stack, baseImage: c.agent.baseImage }),
              runner: c.agent.runner,
              reviewer: c.agent.reviewer,
              timeoutMinutes: c.agent.timeoutMinutes,
            },
          })
        }
      >
        <Field label="Pipeline" id="cfg-pipe-on" hint="Let the factory plan, build and open PRs for tasks from the dashboard or Linear.">
          <label className="flex items-center gap-2 text-sm">
            <input id="cfg-pipe-on" type="checkbox" checked={c.pipeline} onChange={(e) => setC({ ...c, pipeline: e.target.checked })} /> On
          </label>
        </Field>
        <Field label="Toolchain" id="cfg-stack" hint="What the agents, the install command and the tests run with. The factory builds the image; run factory agent build-image after a change.">
          <select
            id="cfg-stack"
            className={INPUT}
            value={custom ? '__custom' : (c.agent.stack ?? 'node')}
            onChange={(e) => setC({ ...c, agent: { ...c.agent, ...(e.target.value === '__custom' ? { stack: null, baseImage: c.agent.baseImage ?? '' } : { stack: e.target.value, baseImage: null }) } })}
          >
            {data.stacks.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name}: {s.tools}
              </option>
            ))}
            <option value="__custom">Your own base image…</option>
          </select>
          {custom && (
            <input
              id="cfg-base"
              aria-label="Base image"
              className={`${INPUT} mono`}
              placeholder="ghcr.io/acme/ci-base:3.2"
              value={c.agent.baseImage ?? ''}
              onChange={(e) => setC({ ...c, agent: { ...c.agent, baseImage: e.target.value } })}
            />
          )}
          {custom && <p className="text-xs text-dim">Pinned to a version tag or @sha256 digest, never :latest, and Debian or Ubuntu based. The factory adds its own layer on top.</p>}
          {c.agent.handSetImage && <p className="text-xs text-st-needs">This project runs the hand-set image {c.agent.handSetImage}. Saving a toolchain here replaces it with one the factory builds.</p>}
        </Field>
        <Field label="Builder / reviewer" id="cfg-runner">
          <div className="flex gap-2">
            <select id="cfg-runner" aria-label="Builder" className={INPUT} value={c.agent.runner} onChange={(e) => setC({ ...c, agent: { ...c.agent, runner: e.target.value as Config['agent']['runner'] } })}>
              <option value="claude-code">Claude Code builds</option>
              <option value="codex">Codex builds</option>
            </select>
            <select aria-label="Reviewer" className={INPUT} value={c.agent.reviewer} onChange={(e) => setC({ ...c, agent: { ...c.agent, reviewer: e.target.value as Config['agent']['reviewer'] } })}>
              <option value="claude-code">Claude Code reviews</option>
              <option value="codex">Codex reviews</option>
            </select>
          </div>
        </Field>
        <Field label="Time limit per run" id="cfg-timeout" hint="Minutes; empty means 20.">
          <input
            id="cfg-timeout"
            type="number"
            min={1}
            max={240}
            className={INPUT}
            value={c.agent.timeoutMinutes ?? ''}
            onChange={(e) => setC({ ...c, agent: { ...c.agent, timeoutMinutes: e.target.value ? Number(e.target.value) : null } })}
          />
        </Field>
        <Field label="Unprotected branch" id="cfg-unprot" hint="Testing only: push even though the default branch is not protected. Every such push is recorded.">
          <label className="flex items-center gap-2 text-sm">
            <input id="cfg-unprot" type="checkbox" checked={c.allowUnprotectedBranch} onChange={(e) => setC({ ...c, allowUnprotectedBranch: e.target.checked })} /> Allow
          </label>
        </Field>
      </Section>

      <Section
        title="Enforcement"
        id="cfg-enf"
        busy={busy}
        dirty={!same(c.enforce, base.enforce)}
        onReset={() => setC({ ...c, enforce: base.enforce })}
        onSave={() =>
          save({
            enforce: {
              identity: c.enforce.identity,
              ...(c.enforce.identity === 'token' ? { tokenEnv: c.enforce.tokenEnv ?? '' } : {}),
              style: c.enforce.style ?? 'gate',
              mergeMethod: c.enforce.mergeMethod ?? 'squash',
              revert: c.enforce.revert ?? 'auto',
              revertWatchHours: c.enforce.revertWatchHours,
              ciChecks: c.enforce.ciChecks,
            },
          })
        }
      >
        <Field label="Merges as" id="cfg-ident" hint="The factory's bot (its GitHub App) is recommended: GitHub then lets only the bot post a passing gate check. A token merges as that token's account.">
          <select id="cfg-ident" className={INPUT} value={c.enforce.identity} onChange={(e) => setC({ ...c, enforce: { ...c.enforce, identity: e.target.value as 'app' | 'token' } })}>
            <option value="app">The factory’s bot</option>
            <option value="token">A token in an environment variable</option>
          </select>
          {c.enforce.identity === 'token' && (
            <input aria-label="Token variable" className={`${INPUT} mono`} placeholder="MY_MERGE_TOKEN" value={c.enforce.tokenEnv ?? ''} onChange={(e) => setC({ ...c, enforce: { ...c.enforce, tokenEnv: e.target.value } })} />
          )}
        </Field>
        <Field label="Style" id="cfg-style" hint="Gate: GitHub requires only the factory's check, and the factory merges. Reviews: GitHub's required approvals stay on, and the factory turns on GitHub auto-merge.">
          <select id="cfg-style" className={INPUT} value={c.enforce.style ?? 'gate'} onChange={(e) => setC({ ...c, enforce: { ...c.enforce, style: e.target.value as 'gate' | 'reviews' } })}>
            <option value="gate">Gate (the factory merges)</option>
            <option value="reviews">Reviews (GitHub auto-merge)</option>
          </select>
        </Field>
        <Field label="Merge method" id="cfg-merge">
          <select id="cfg-merge" className={INPUT} value={c.enforce.mergeMethod ?? 'squash'} onChange={(e) => setC({ ...c, enforce: { ...c.enforce, mergeMethod: e.target.value as 'squash' } })}>
            <option value="squash">Squash</option>
            <option value="merge">Merge commit</option>
            <option value="rebase">Rebase</option>
          </select>
        </Field>
        <Field label="CI that must pass" id="cfg-ci" hint="Check names as GitHub shows them, separated by commas.">
          <input
            id="cfg-ci"
            className={`${INPUT} mono`}
            value={c.enforce.ciChecks.join(', ')}
            onChange={(e) => setC({ ...c, enforce: { ...c.enforce, ciChecks: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) } })}
          />
        </Field>
        <Field label="When main breaks" id="cfg-revert" hint="After a merge, the factory watches main's CI. Auto reverts its own clear-cut merges; ask hands people a revert PR.">
          <div className="flex gap-2">
            <select id="cfg-revert" className={INPUT} value={c.enforce.revert ?? 'auto'} onChange={(e) => setC({ ...c, enforce: { ...c.enforce, revert: e.target.value as 'auto' } })}>
              <option value="auto">Revert automatically</option>
              <option value="ask">Ask a person</option>
              <option value="off">Do not watch</option>
            </select>
            <input
              aria-label="Watch hours"
              type="number"
              min={1}
              max={168}
              className={INPUT}
              placeholder="24 hours"
              value={c.enforce.revertWatchHours ?? ''}
              onChange={(e) => setC({ ...c, enforce: { ...c.enforce, revertWatchHours: e.target.value ? Number(e.target.value) : null } })}
            />
          </div>
        </Field>
      </Section>

      <Section
        title="Linear"
        id="cfg-lin"
        busy={busy}
        dirty={!same(c.linear, base.linear)}
        onReset={() => setC({ ...c, linear: base.linear })}
        onSave={() => save({ linear: c.linear })}
      >
        <Field label="Use Linear" id="cfg-lin-on" hint="Issues with the label become tasks, and each task's status follows in Linear.">
          <label className="flex items-center gap-2 text-sm">
            <input
              id="cfg-lin-on"
              type="checkbox"
              checked={c.linear !== null}
              onChange={(e) => setC({ ...c, linear: e.target.checked ? (base.linear ?? { team: '', label: 'factory', project: null, apiKeyEnv: 'LINEAR_API_KEY' }) : null })}
            />{' '}
            On
          </label>
        </Field>
        {c.linear && (
          <>
            <Field label="Team key" id="cfg-lin-team">
              <input id="cfg-lin-team" className={INPUT} placeholder="ENG" value={c.linear.team} onChange={(e) => setC({ ...c, linear: { ...c.linear!, team: e.target.value } })} />
            </Field>
            <Field label="Label" id="cfg-lin-label">
              <input id="cfg-lin-label" className={INPUT} value={c.linear.label} onChange={(e) => setC({ ...c, linear: { ...c.linear!, label: e.target.value } })} />
            </Field>
            <Field label="Project (optional)" id="cfg-lin-proj">
              <input id="cfg-lin-proj" className={INPUT} value={c.linear.project ?? ''} onChange={(e) => setC({ ...c, linear: { ...c.linear!, project: e.target.value || null } })} />
            </Field>
            <Field label="API key variable" id="cfg-lin-key" hint="The name of the environment variable that holds your Linear key, never the key.">
              <input id="cfg-lin-key" className={`${INPUT} mono`} value={c.linear.apiKeyEnv} onChange={(e) => setC({ ...c, linear: { ...c.linear!, apiKeyEnv: e.target.value } })} />
            </Field>
          </>
        )}
      </Section>
    </>
  );
}
