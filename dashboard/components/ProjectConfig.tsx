'use client';

// One project's settings that are saved to masna.yml: what Masna may do with pull requests, where
// tasks come from, what the agents run on, how it merges, and the testing switch. Edits collect in
// one form and save together from the bar at the bottom; the engine checks every field again. The
// page puts its own parts (the overview, the auto-merge levels, the GitHub identity, the stop
// button) into the slots, so the sections stay in one order.

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Bone } from './Skeleton';
import type { SettingsView } from '@api/types.ts';
import { postAction } from '../lib/api';
import { configChanges, configPatch, refusedRow, type Config } from '../lib/configPatch';
import { COMPUTER_SETTINGS } from '../lib/route';
import { presetName, stepModels, type Answer } from '../lib/settings';
import { SaveLabel } from './Saving';
import { Choice, Feedback, FIELD, Group, Section, SettingRow, Switch, TEXT_LINK } from './settings/parts';
import { Button } from './ui/button';
import { Select } from './ui/select';

/** Parts the page puts between and into the form's sections. */
const LINEAR_STATE_FIELDS = [
  ['new', 'Queued'], ['planning', 'Planning'], ['plan_review', 'Plan to approve'], ['approved', 'Approved'],
  ['building', 'Building'], ['test_review', 'Tests to check'], ['reviewing', 'Reviewing'], ['fixing', 'Fixing'],
  ['pr_open', 'Pull request open'], ['stuck', 'Stuck'], ['done', 'Done'], ['cancelled', 'Cancelled'],
] as const;

export type SlotId = 'overview' | 'gate' | 'github' | 'stop' | 'reverts';

export function ProjectConfig({
  data,
  csrf,
  editable,
  onSaved,
  slots,
}: {
  data: SettingsView;
  csrf: string | null;
  /** False where settings are changed in masna.yml: the values show, the controls do not take edits. */
  editable: boolean;
  onSaved: () => Promise<void>;
  slots: Partial<Record<SlotId, ReactNode>>;
}) {
  const [c, setC] = useState<Config>(data.config);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Answer | null>(null);
  // The row a refused save is shown at, when one setting caused it.
  const [refused, setRefused] = useState<string | null>(null);
  const base = data.config;
  // A save, or a change made from the CLI, comes back as new data: start from it.
  const saved = JSON.stringify(data.config);
  useEffect(() => setC(data.config), [saved]); // eslint-disable-line react-hooks/exhaustive-deps

  const changes = configChanges(base, c);
  // The saved note fades with its bar after a few seconds.
  useEffect(() => {
    if (!note?.ok) return;
    const t = setTimeout(() => setNote(null), 6000);
    return () => clearTimeout(t);
  }, [note]);
  const save = async () => {
    if (!csrf) return;
    setBusy(true);
    const row = refusedRow(base, c);
    const r = await postAction(`/api/projects/${encodeURIComponent(data.project)}/config`, { patch: configPatch(base, c) }, csrf);
    // Keep the bar busy until the saved settings are back, so the old values never flash.
    if (r.ok) await onSaved();
    setBusy(false);
    setRefused(r.ok ? null : row);
    setNote({ ok: r.ok, text: r.ok ? (r.note ?? 'Saved.') : (r.error ?? 'Masna refused.') });
  };
  const at = (row: string): Answer | null => (note && !note.ok && refused === row ? note : null);
  const custom = c.agent.baseImage !== null;
  const agent = (a: Partial<Config['agent']>) => setC({ ...c, agent: { ...c.agent, ...a } });
  const enforce = (e: Partial<Config['enforce']>) => setC({ ...c, enforce: { ...c.enforce, ...e } });
  const scope = c.prs ?? data.prScope.scope;
  const off = !editable;
  const enc = encodeURIComponent(data.project);
  const steps = stepModels(c, data.defaults);
  // Without its key Linear can do nothing, so its switches wait for one. Off stays possible.
  const noKey = !data.linearKey.set;

  return (
    <>
      {slots.overview}

      <Section id="general" title="Pull requests" about="How far Masna goes on this repository’s pull requests, and whose it looks at." disabled={off}>
        <SettingRow
          id="mode"
          label="How much Masna may do"
          hint="Watch only, comment on each pull request, or merge what your rules allow."
          note={at('mode')}
          below={
            c.mode === 'advisory' ? (
              <label className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-dim">
                Post the verdict
                <Select
                  label="Post the verdict as"
                  value={c.advisoryChannel}
                  onChange={(v) => setC({ ...c, advisoryChannel: v })}
                  options={[
                    { value: 'comment', label: 'As one PR comment, edited in place' },
                    { value: 'check_run', label: 'As a neutral check run (needs the GitHub App)' },
                  ]}
                />
              </label>
            ) : undefined
          }
        >
          <Choice
            label="How much Masna may do"
            value={c.mode}
            onChange={(v) => setC({ ...c, mode: v })}
            options={[
              { value: 'observe', label: 'Observe' },
              { value: 'advisory', label: 'Advise' },
              { value: 'enforce', label: 'Enforce' },
            ]}
          />
        </SettingRow>
        <SettingRow
          label="Which pull requests"
          note={at('prs')}
          hint={
            scope === 'mine'
              ? data.prScope.login
                ? `Only those opened by ${data.prScope.login}${data.prScope.bot ? ` or ${data.prScope.bot}` : ''}, and those from Masna’s tasks. Anyone else’s is left to people.`
                : 'Masna does not know your GitHub username yet, so it works on every pull request. Set it below, or connect a GitHub App you own.'
              : 'Every pull request on the repository, including collaborators’ and bots’ such as Dependabot.'
          }
        >
          <Choice
            label="Which pull requests"
            value={scope}
            onChange={(v) => setC({ ...c, prs: v })}
            options={[
              { value: 'mine', label: 'Yours and Masna’s' },
              { value: 'all', label: 'Every pull request' },
            ]}
          />
        </SettingRow>
        <SettingRow label="Your GitHub username" htmlFor="cfg-login" note={at('login')} hint="The account you comment and open pull requests from here. Masna acts on its comments and the repository owner’s. Empty uses Masna’s.">
          <input
            id="cfg-login"
            className={`${FIELD} w-56`}
            value={c.githubLogin ?? ''}
            placeholder={data.prScope.login ?? 'GitHub username'}
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => setC({ ...c, githubLogin: e.target.value || null })}
          />
        </SettingRow>
      </Section>

      <Section id="tasks" title="Tasks" about="Whether Masna plans and builds tasks for this project, and where the tasks come from." disabled={off}>
        <SettingRow id="workflow" label="Task pipeline" note={at('pipeline')} hint="Masna plans, builds and opens pull requests for tasks. You approve each plan before any code is written.">
          <Switch label="Task pipeline" on={c.pipeline} disabled={off} onChange={(v) => setC({ ...c, pipeline: v })} />
        </SettingRow>
        <SettingRow
          label="Base branch"
          htmlFor="cfg-base"
          note={at('base-branch')}
          hint="Where tasks start and their pull requests merge. Left empty, GitHub’s default branch. The policy, rules and memory are always read from the default branch."
          below={
            data.defaultBranch ? (
              <p className="text-dim">
                {c.baseBranch ? 'GitHub’s default branch is ' : 'Using '}
                <span className="code text-xs text-ink">{data.defaultBranch}</span>
                {c.baseBranch ? '. Clear the field to use it.' : ', GitHub’s default branch.'}
              </p>
            ) : undefined
          }
        >
          <input id="cfg-base" aria-label="Base branch" className={`${FIELD} code w-64`} placeholder={data.defaultBranch ?? 'Default branch'} autoCapitalize="none" spellCheck={false} value={c.baseBranch ?? ''} onChange={(e) => setC({ ...c, baseBranch: e.target.value || null })} />
        </SettingRow>
        <SettingRow label="Install before planning" note={at('install-before-plan')} hint="Runs the policy’s install command before the plan is written, so the planner can read your dependencies. Planning takes longer.">
          <Switch label="Install before planning" on={c.installBeforePlan} disabled={off} onChange={(v) => setC({ ...c, installBeforePlan: v })} />
        </SettingRow>
        <SettingRow
          id="linear"
          label="Take tasks from Linear"
          note={at('linear')}
          hint="Only issues with the label become tasks. Each task’s status follows in Linear, and removing the label stops the task."
          below={
            c.linear || noKey ? (
              <div className="flex flex-col gap-2">
                {noKey && (
                  <p className="text-you">
                    Masna has no Linear API key yet.{' '}
                    <Link href={`${COMPUTER_SETTINGS}#credentials`} className={TEXT_LINK}>
                      Add it in Sign-in and keys
                    </Link>
                    , then switch Linear on here.
                  </p>
                )}
                {c.linear && (
                  <>
                <div className="flex flex-wrap gap-2">
                  <label className="flex flex-col gap-1 text-xs text-dim">
                    Team key
                    <input aria-label="Team key" className={`${FIELD} w-24`} placeholder="ENG" value={c.linear.team} onChange={(e) => setC({ ...c, linear: { ...c.linear!, team: e.target.value } })} />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-dim">
                    Label
                    <input aria-label="Label" className={`${FIELD} w-32`} value={c.linear.label} onChange={(e) => setC({ ...c, linear: { ...c.linear!, label: e.target.value } })} />
                  </label>
                  <label className="flex min-w-0 flex-col gap-1 text-xs text-dim">
                    Linear project (optional)
                    <input aria-label="Project (optional)" className={`${FIELD} w-48`} value={c.linear.project ?? ''} onChange={(e) => setC({ ...c, linear: { ...c.linear!, project: e.target.value || null } })} />
                  </label>
                  <label className="flex min-w-0 flex-col gap-1 text-xs text-dim">
                    API key variable
                    <input id="cfg-lin-key" className={`${FIELD} code w-48`} value={c.linear.apiKeyEnv} onChange={(e) => setC({ ...c, linear: { ...c.linear!, apiKeyEnv: e.target.value } })} />
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-xs text-dim">Whose issues</span>
                  <Choice
                    label="Whose issues"
                    value={c.linear.issues}
                    onChange={(v) => setC({ ...c, linear: { ...c.linear!, issues: v } })}
                    options={[
                      { value: 'mine', label: 'Mine' },
                      { value: 'all', label: 'Everyone’s' },
                    ]}
                  />
                </div>
                <p className="text-dim">
                  {c.linear.issues === 'mine'
                    ? 'Masna takes issues assigned to you (the owner of the API key), and ones you opened that nobody is assigned to, which it assigns to you. Giving an issue to someone else stops its task.'
                    : 'Masna takes every labelled issue, whoever it belongs to. Use this only if nobody else runs Masna on this team.'}
                </p>
                <label className="flex items-center gap-2 text-xs text-dim">
                  <input type="checkbox" disabled={noKey} checked={c.linear.restartReopened} onChange={(e) => setC({ ...c, linear: { ...c.linear!, restartReopened: e.target.checked } })} />
                  Start a new task when a finished task’s issue is moved back to an open status
                </label>
                <label className="flex items-center gap-2 text-xs text-dim">
                  <input type="checkbox" disabled={noKey} checked={c.linear.subIssues} onChange={(e) => setC({ ...c, linear: { ...c.linear!, subIssues: e.target.checked } })} />
                  Plan an issue’s sub-issues with it, and move them as it moves
                </label>
                <details>
                  <summary className="cursor-pointer text-xs text-dim">Status names, if your team calls them something else</summary>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {LINEAR_STATE_FIELDS.map(([state, name]) => (
                      <label key={state} className="flex flex-col gap-1 text-xs text-dim">
                        {name}
                        <input
                          aria-label={`Linear status for ${name}`}
                          className={`${FIELD} w-36`}
                          placeholder="Default"
                          value={c.linear!.states[state] ?? ''}
                          onChange={(e) => setC({ ...c, linear: { ...c.linear!, states: { ...c.linear!.states, [state]: e.target.value } } })}
                        />
                      </label>
                    ))}
                  </div>
                  <p className="mt-1 text-dim">Write each status as your Linear team names it. An empty one goes back to Masna’s name when saved.</p>
                </details>
                <p className="text-dim">
                  The variable is the name of the key, never the key. Its value is saved for every project in{' '}
                  <Link href={`${COMPUTER_SETTINGS}#credentials`} className={TEXT_LINK}>
                    Sign-in and keys
                  </Link>
                  .
                </p>
                  </>
                )}
              </div>
            ) : undefined
          }
        >
          <Switch label="Use Linear" on={c.linear !== null} disabled={off || (noKey && c.linear === null)} onChange={(v) => setC({ ...c, linear: v ? (base.linear ?? { team: '', label: 'masna', project: null, apiKeyEnv: data.linearKey.env, issues: 'mine', restartReopened: false, subIssues: false, states: {} as Record<string, string> }) : null, ...(v ? { board: null } : {}) })} />
        </SettingRow>
        <SettingRow
          id="board"
          label="Take tasks from a GitHub board"
          note={at('board')}
          hint={`Cards moved to “Ready for Masna” become tasks, and each card follows its task across the board.${c.linear ? ' Turning this on turns Linear off: a project takes tasks from one of them.' : ''}`}
          below={
            c.board ? (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-2">
                  <label className="flex min-w-0 flex-1 basis-64 flex-col gap-1 text-xs text-dim">
                    Board address
                    <input id="cfg-board-url" className={FIELD} placeholder="https://github.com/users/you/projects/1" value={c.board.url} onChange={(e) => setC({ ...c, board: { ...c.board!, url: e.target.value } })} />
                  </label>
                  <label className="flex min-w-0 flex-col gap-1 text-xs text-dim">
                    Token variable
                    <input id="cfg-board-key" className={`${FIELD} code w-48`} value={c.board.tokenEnv} onChange={(e) => setC({ ...c, board: { ...c.board!, tokenEnv: e.target.value } })} />
                  </label>
                </div>
                <p className="text-dim">
                  Open the board on GitHub and copy its address. The variable names a classic GitHub token with the project scope; its value is saved in{' '}
                  <Link href={`${COMPUTER_SETTINGS}#credentials`} className={TEXT_LINK}>
                    Sign-in and keys
                  </Link>
                  .
                </p>
                <label className="flex items-center gap-2 text-xs text-dim">
                  <input type="checkbox" checked={c.board!.restartReopened} onChange={(e) => setC({ ...c, board: { ...c.board!, restartReopened: e.target.checked } })} />
                  Start a new task when a finished card is moved back to “Ready for Masna”
                </label>
              </div>
            ) : undefined
          }
        >
          <Switch label="Use a GitHub board" on={c.board !== null} disabled={off} onChange={(v) => setC({ ...c, board: v ? (base.board ?? { url: '', tokenEnv: 'MASNA_BOARD_TOKEN', restartReopened: false }) : null, ...(v ? { linear: null } : {}) })} />
        </SettingRow>
      </Section>

      <Section id="build" title="Agents" about="Who does each step, and what the agents and tests run on." disabled={off}>
        <SettingRow
          label="Steps and models"
          hint={
            <>
              The {presetName(c.workflow.preset)} workflow{c.workflow.customized.length ? `, with ${c.workflow.customized.length} of its settings changed` : ''}. {steps.map((s) => `${s.step}: ${s.model}`).join('. ')}.
            </>
          }
        >
          <Link href={`/p/${enc}/workflow`} className={TEXT_LINK}>
            Change on Workflow
          </Link>
        </SettingRow>
        <SettingRow
          label="Toolchain"
          htmlFor="cfg-stack"
          note={at('toolchain')}
          hint={
            <>
              {custom ? 'Pinned to a version tag or @sha256 digest, never :latest, and Debian or Ubuntu based.' : `${data.stacks.find((s) => s.name === (c.agent.stack ?? 'node'))?.tools ?? ''}.`} After a change, build the agents’ image again in{' '}
              <Link href={`${COMPUTER_SETTINGS}#computer`} className={TEXT_LINK}>
                This computer
              </Link>
              .
            </>
          }
          below={
            custom || c.agent.handSetImage ? (
              <>
                {custom && <input aria-label="Base image" className={`${FIELD} code w-full max-w-md`} placeholder="ghcr.io/acme/ci-base:3.2" value={c.agent.baseImage ?? ''} onChange={(e) => agent({ baseImage: e.target.value })} />}
                {c.agent.handSetImage && <p className="text-dim">This project runs the hand-set image {c.agent.handSetImage}. Saving a toolchain here replaces it with one Masna builds.</p>}
              </>
            ) : undefined
          }
        >
          <Select
            id="cfg-stack"
            label="Toolchain"
            className="w-56"
            value={custom ? '__custom' : (c.agent.stack ?? 'node')}
            onChange={(v) => agent(v === '__custom' ? { stack: null, baseImage: c.agent.baseImage ?? '' } : { stack: v, baseImage: null })}
            options={[...data.stacks.map((s) => ({ value: s.name, label: s.name, hint: s.tools })), { value: '__custom', label: 'Your own base image…' }]}
          />
        </SettingRow>
        <SettingRow label="Time limit for one run" htmlFor="cfg-time" note={at('time')} hint="How long one agent run may take before Masna stops it. Empty is 20 minutes.">
          <span className="flex items-center gap-2 text-dim">
            <input
              id="cfg-time"
              aria-label="Time limit per run, minutes"
              type="number"
              min={1}
              max={240}
              placeholder="20"
              className={`${FIELD} w-20`}
              value={c.agent.timeoutMinutes ?? ''}
              onChange={(e) => agent({ timeoutMinutes: e.target.value ? Number(e.target.value) : null })}
            />
            min
          </span>
        </SettingRow>
        <SettingRow label="Tasks at once" htmlFor="cfg-tasks" note={at('tasks-at-once')} hint="How many of this project’s approved tasks may build at the same time. Above 1, a task that changes a file of an unmerged one waits until that pull request is merged or closed.">
          <input
            id="cfg-tasks"
            aria-label="Tasks at once"
            type="number"
            min={1}
            max={16}
            className={`${FIELD} w-20`}
            value={c.tasksAtOnce || ''}
            onChange={(e) => setC({ ...c, tasksAtOnce: Number(e.target.value) })}
          />
        </SettingRow>
        <SettingRow label="Agents at once" hint="The limit for all projects together.">
          <Link href={`${COMPUTER_SETTINGS}#workers`} className={TEXT_LINK}>
            Queue and limits
          </Link>
        </SettingRow>
      </Section>

      {slots.gate}

      <Section id="merge" title="Merging" about="How a pull request is merged once it may be, and what happens after." disabled={off}>
        <SettingRow
          label="Merges as"
          htmlFor="cfg-ident"
          note={at('identity')}
          hint="Masna’s bot (its GitHub App) is recommended: GitHub then lets only the bot post a passing check."
          below={
            c.enforce.identity === 'token' ? (
              <label className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-dim">
                The variable that holds the token
                <input aria-label="Token variable" className={`${FIELD} code w-56`} placeholder="MY_MERGE_TOKEN" value={c.enforce.tokenEnv ?? ''} onChange={(e) => enforce({ tokenEnv: e.target.value })} />
              </label>
            ) : undefined
          }
        >
          <Select
            id="cfg-ident"
            className="w-64"
            value={c.enforce.identity}
            onChange={(v) => enforce({ identity: v })}
            options={[
              { value: 'app', label: 'Masna’s bot' },
              { value: 'token', label: 'A token in an environment variable' },
            ]}
          />
        </SettingRow>
        <SettingRow label="Who presses merge" note={at('style')} hint="Masna merges: GitHub requires only Masna’s check. GitHub auto-merge: GitHub’s required approvals stay on, and Masna turns its auto-merge on.">
          <Choice
            label="Style"
            value={c.enforce.style ?? 'gate'}
            onChange={(v) => enforce({ style: v })}
            options={[
              { value: 'gate', label: 'Masna merges' },
              { value: 'reviews', label: 'GitHub auto-merge' },
            ]}
          />
        </SettingRow>
        <SettingRow label="Merge method" note={at('method')}>
          <Choice
            label="Merge method"
            value={c.enforce.mergeMethod ?? 'squash'}
            onChange={(v) => enforce({ mergeMethod: v })}
            options={[
              { value: 'squash', label: 'Squash' },
              { value: 'merge', label: 'Merge commit' },
              { value: 'rebase', label: 'Rebase' },
            ]}
          />
        </SettingRow>
        <SettingRow label="CI that must pass" htmlFor="cfg-ci" note={at('ci')} hint="Check names as GitHub shows them, separated by commas.">
          <input
            id="cfg-ci"
            className={`${FIELD} code w-64`}
            value={c.enforce.ciChecks.join(', ')}
            onChange={(e) => enforce({ ciChecks: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })}
          />
        </SettingRow>
        {c.mode === 'enforce' && !c.enforce.ciChecks.length && (
          <p role="status" className="px-4 pb-3 text-xs text-you">
            No CI is listed, so Masna never merges on its own here. You can still approve and merge each pull request yourself.
          </p>
        )}
        <SettingRow
          label="Delete the branch after a merge"
          note={at('delete-branch')}
          hint="Each pull request can still keep its branch from its page. Forks, protected branches and branches other pull requests use are always kept."
          below={
            data.pending.includes('autoDelete') ? (
              <span role="status" className="sf-skeleton flex h-4 items-center">
                <span className="sr-only">Reading the repository’s settings on GitHub</span>
                <Bone className="h-2 w-72" />
              </span>
            ) : data.repoDeletesBranches ? (
              <p className="text-dim">GitHub already deletes every merged branch on this repository (Settings, General, “Automatically delete head branches”), so “Keep it” on a pull request has no effect. Turn that off on GitHub to let Masna decide per pull request.</p>
            ) : undefined
          }
        >
          <Switch id="cfg-delete-branch" label="Delete branch after merge" on={c.deleteBranch} disabled={off} onChange={(v) => setC({ ...c, deleteBranch: v })} />
        </SettingRow>
        <Group id="after" label="After a merge" />
        <SettingRow label="When the main branch breaks" note={at('watch')} hint="Masna watches the default branch’s CI after each merge. It can revert its own clear-cut merges, or hand you a revert pull request.">
          <Choice
            label="When main breaks"
            value={c.enforce.revert ?? 'auto'}
            onChange={(v) => enforce({ revert: v })}
            options={[
              { value: 'auto', label: 'Revert for me' },
              { value: 'ask', label: 'Open a revert PR' },
              { value: 'off', label: 'Don’t watch' },
            ]}
          />
        </SettingRow>
        <SettingRow label="Watch for" htmlFor="cfg-watch" hint="How long after a merge a break still counts as caused by it. Empty is 24 hours.">
          <span className="flex items-center gap-2 text-dim">
            <input
              id="cfg-watch"
              aria-label="Watch hours"
              type="number"
              min={1}
              max={168}
              placeholder="24"
              className={`${FIELD} w-20`}
              value={c.enforce.revertWatchHours ?? ''}
              onChange={(e) => enforce({ revertWatchHours: e.target.value ? Number(e.target.value) : null })}
            />
            hours
          </span>
        </SettingRow>
        {slots.reverts}
      </Section>

      {slots.github}

      <Section id="danger" title="Danger" about="For when something looks wrong, and for testing.">
        {slots.stop}
        <SettingRow label="Push to an unprotected branch" note={at('unprotected')} hint="Testing only: push even though the default branch is not protected. Every such push is recorded.">
          <Switch label="Allow pushing to an unprotected branch" on={c.allowUnprotectedBranch} disabled={off} onChange={(v) => setC({ ...c, allowUnprotectedBranch: v })} />
        </SettingRow>
      </Section>

      {editable && (changes.length > 0 || note) && (
        <div role="region" aria-label="Unsaved changes" className="sticky bottom-4 z-20 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-panel px-4 py-3 text-[13px] shadow-pop ring-1 ring-line-2">
          {busy ? (
            <p className="min-w-0 flex-1 text-dim" role="status">
              Saving to masna.yml…
            </p>
          ) : changes.length === 0 ? (
            <Feedback note={note} className="min-w-0 flex-1" />
          ) : (
            <p className="min-w-0 flex-1 basis-64" role="status">
              <span className="font-medium">
                {changes.length} unsaved change{changes.length === 1 ? '' : 's'}
              </span>
              <span className="text-dim">: {changes.join('; ')}</span>
            </p>
          )}
          {changes.length > 0 && (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setC(base);
                  setNote(null);
                  setRefused(null);
                }}
              >
                Discard
              </Button>
              <Button type="button" disabled={busy} onClick={save}>
                <SaveLabel busy={busy} idle="Save changes" />
              </Button>
            </>
          )}
          {/* The reason stays beside the button that sent it; with one row changed it is at that row too. */}
          {note && !note.ok && changes.length > 0 && <Feedback note={note} className="basis-full" />}
        </div>
      )}
    </>
  );
}
