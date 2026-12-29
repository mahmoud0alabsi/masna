'use client';

// One project's settings. The page opens with how the project is set up now, then holds what can
// be changed: the form saved to masna.yml (ProjectConfig) with, between its sections, the parts
// that act at once (the auto-merge levels, the stop button) and the parts that only report.

import Link from 'next/link';
import { rulesPageHref } from '../../lib/route';
import { useState } from 'react';
import type { PolicyFileView, SettingsView, SetupReport } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { connectionSummary } from '../../lib/connections';
import { ago } from '../../lib/format';
import { COMPUTER_SETTINGS } from '../../lib/route';
import { answerOf, GLOBAL_SECTIONS, projectSummary, PROJECT_SECTIONS, shortError, type Answer } from '../../lib/settings';
import { BROKE_STATUSES, enforceEventText, plural, safeHttp, WATCH_WORDS } from '../../lib/words';
import { ConfirmDialog } from '../ConfirmDialog';
import { useSession } from '../LiveProvider';
import { ProjectConfig } from '../ProjectConfig';
import type { NavGroup } from '../SettingsNav';
import { Command, DangerButton, Mark, More, Section, SettingRow, SettingsPage, TEXT_LINK, Value } from '../settings/parts';
import { Bone } from '../Skeleton';
import { State } from '../State';
import { Button } from '../ui/button';
import { useApi } from '../useApi';
import { useHashTarget } from '../useHashTarget';
import { useNow } from '../useNow';
import { useRoute } from '../useRoute';
import { BusyButton, SaveLabel } from '../Saving';

const TIER_NAME = { low: 'Low risk', medium: 'Medium risk' } as const;

type Pending = { title: string; body: string; label: string; danger?: boolean; run: () => Promise<void> } | null;

/** A value on its way from GitHub. */
function Waiting({ w, label }: { w: string; label: string }) {
  return (
    <span role="status" className="sf-skeleton inline-flex h-4 items-center">
      <span className="sr-only">{label}</span>
      <Bone className={`h-2 ${w}`} />
    </span>
  );
}

export function Settings() {
  const route = useRoute();
  const project = route?.kind === 'project' ? route.project : null;
  const enc = project ? encodeURIComponent(project) : '';
  const { session } = useSession();
  const now = useNow(30_000);
  const { data, error, reload } = useApi<SettingsView>(project ? `/api/projects/${enc}/settings` : null, { project: project ?? undefined, jobs: true });
  // The same checks as the setup list, for the Connections row.
  const setup = useApi<SetupReport>(project ? '/api/setup' : null, { setup: true });
  // Where the repository's rules file is, and whether it is in place.
  const policy = useApi<PolicyFileView>(project ? `/api/setup/policy?project=${enc}` : null, { setup: true });
  useHashTarget(Boolean(data));
  const [pending, setPending] = useState<Pending>(null);
  // What the engine answered, kept at the row that asked.
  const [notes, setNotes] = useState<Record<string, Answer>>({});
  const [busy, setBusy] = useState(false);
  const [sendingRow, setSendingRow] = useState<string | null>(null);

  if (!route) return <State kind="loading" layout="settings" />;
  if (error && !data) return <State kind="error" text={error} />;
  // The project's name and its sections are known from the address: only the values wait.
  const groups: NavGroup[] = [
    { label: project ?? '', sections: PROJECT_SECTIONS },
    { label: 'All projects', href: COMPUTER_SETTINGS, sections: GLOBAL_SECTIONS.filter((x) => x.id !== 'app' && x.id !== 'stop').map((x) => ({ ...x, href: `${COMPUTER_SETTINGS}#${x.id}` })) },
  ];
  if (!data || !project) return <SettingsPage key="loading" scope={project ?? ''} groups={groups} loading />;

  const can = session?.can;
  const editable = Boolean(can?.config && session);
  const send = async (row: string, path: string, body: object, okText: string) => {
    if (!session) return;
    setBusy(true);
    setSendingRow(row);
    const r = await postAction(path, body, session.csrf);
    setBusy(false);
    setSendingRow(null);
    setNotes((n) => ({ ...n, [row]: answerOf(r, okText) }));
  };
  const tierSwitch = (tier: 'low' | 'medium', on: boolean, force = false) =>
    setPending({
      title: on ? `Let ${TIER_NAME[tier].toLowerCase()} PRs merge without a person?` : `Send ${TIER_NAME[tier].toLowerCase()} PRs back to a person?`,
      body: on
        ? force
          ? 'This tier has not graduated. The ledger records that you switched it on early, and the first revert sends it back to a person.'
          : 'PRs in this tier merge on their own once their checks pass. The first revert sends the tier back to a person.'
        : 'Every PR in this tier needs a person again.',
      label: on ? (force ? 'Switch on anyway' : 'Let it auto-merge') : 'Needs a person',
      danger: on,
      run: () => send(tier, `/api/projects/${enc}/tier`, { tier, on, force }, on ? `${TIER_NAME[tier]} is switched on.` : `${TIER_NAME[tier]} needs a person again.`),
    });

  const e = data.enforce;
  const k = e?.killed;
  const h = data.health;
  // Parts GitHub has not answered for yet: they show a placeholder until the page is told.
  const waiting = new Set(data.pending);
  const gh = data.github;
  const warnings: string[] = [];
  if (h.poll && !h.poll.ok) warnings.push(`Could not read ${data.repo} from GitHub ${ago(h.poll.at, now)}: ${shortError(h.poll.error ?? '')}.${gh.via === 'app' ? '' : ` Check that ${data.tokenEnv} holds a token with read access to this repo.`}`);
  if (gh.via === 'tokens' && !h.readTokenSet) warnings.push(`${data.tokenEnv} is not set, so GitHub is read without a token: public repos only, 60 requests an hour.`);
  if (h.writeTokenSet === false) warnings.push(`Advisory mode is on but ${data.writeTokenEnv ?? 'write_token_env'} is not set, so nothing is posted to PRs.`);
  if (h.failedJobs) warnings.push(`${plural(h.failedJobs, 'job')} gave up after 5 tries. Fix the cause, then retry them.`);
  const enforceToken = data.config.enforce.identity === 'token' && gh.via === 'app' && (data.mode === 'enforce' || data.enforce);
  const reverts = data.reverts.filter((w) => BROKE_STATUSES.includes(w.status));
  const conn = setup.data
    ? connectionSummary(setup.data, data.project, { bot: gh.via === 'app' ? gh.bot : null, linearTeam: data.config.linear?.team || null, board: data.config.board !== null })
    : null;
  const summary = projectSummary(data);
  const tiers = (e?.tiers ?? data.graduation?.tiers ?? []).filter((t) => t.tier === 'low' || t.tier === 'medium');
  const missed = data.graduation?.missedAutomation ?? 0;
  const p = policy.data;
  const policyUrl = safeHttp(p?.fileUrl);

  const overview = (
    <Section id="overview" title="Overview" about="How this project is set up now.">
      <SettingRow label="Repository" hint={<>Its settings are saved to <span className="code text-xs">masna.yml</span> in Masna’s folder.</>}>
        <Value code>{data.repo}</Value>
      </SettingRow>
      {summary.map((s) => (
        <SettingRow key={s.key} label={s.label} hint={s.value}>
          <Mark tone={s.tone}>{s.mark}</Mark>
        </SettingRow>
      ))}
      {/* Left out until the checks are in: the row never guesses. */}
      {!setup.data && !setup.error && (
        <SettingRow label="Connections" hint={<Waiting w="w-64" label="Checking the connections" />}>
          <Waiting w="w-20" label="Checking the connections" />
        </SettingRow>
      )}
      {conn && (
        <SettingRow
          label="Connections"
          hint={conn.detail}
          below={
            conn.problems.length > 0 ? (
              <ul className="flex flex-col gap-1">
                {conn.problems.map((x) => (
                  <li key={`${x.what}-${x.line}`} className="flex flex-wrap items-baseline gap-x-2 text-dim">
                    <Link href={x.href} className={TEXT_LINK}>
                      {x.what}
                    </Link>
                    <span className="min-w-0 break-words">{shortError(x.line)}</span>
                  </li>
                ))}
              </ul>
            ) : undefined
          }
        >
          <Mark tone={conn.ok ? 'ok' : 'bad'}>{conn.label}</Mark>
        </SettingRow>
      )}
      {warnings.length > 0 && (
        <SettingRow
          stack
          label={<Mark tone="you">Needs attention</Mark>}
          note={notes.health}
          hint={
            <span className="flex flex-col gap-1">
              {warnings.map((w) => (
                <span key={w}>{w}</span>
              ))}
            </span>
          }
        >
          {((h.failedJobs > 0 && can?.retryJobs) || (enforceToken && editable)) && (
            <span className="flex flex-wrap gap-2">
              {enforceToken && editable && (
                <BusyButton
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    await send('health', `/api/projects/${enc}/config`, { patch: { enforce: { identity: 'app' } } }, 'Enforce mode now merges as Masna’s bot.');
                    reload();
                  }}
                >
                  Merge as Masna’s bot instead of {data.config.enforce.tokenEnv}
                </BusyButton>
              )}
              {h.failedJobs > 0 && can?.retryJobs && (
                <BusyButton
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    await send('health', '/api/jobs/retry', { project: data.project }, 'Retrying.');
                    reload();
                  }}
                >
                  Retry the {plural(h.failedJobs, 'job')}
                </BusyButton>
              )}
            </span>
          )}
        </SettingRow>
      )}
    </Section>
  );

  const stopped = k?.on
    ? k.scope === 'env'
      ? 'Stopped by MASNA_KILL_SWITCH on the server. Every pull request needs a person until it is unset.'
      : `Stopped for ${k.scope === 'global' ? 'every project' : data.project}${k.by ? ` by ${k.by}` : ''}${k.at ? ` ${ago(k.at, now)}` : ''}. Every pull request needs a person.`
    : null;
  const gate = (
    <Section
      id="gate"
      title="Auto-merge"
      about="Which pull requests merge with no person. A risk level may be switched on after 30 settled pull requests it would have merged, with no reverts and at most 1.5% drawing a change request."
    >
      <SettingRow
        label="Now"
        note={notes.resume}
        hint={
          !e || data.mode !== 'enforce'
            ? `Masna merges nothing here: this project is set to ${data.mode === 'advisory' ? 'Advise' : data.mode === 'observe' ? 'Observe' : data.mode}. The levels below take effect once it is set to Enforce.`
            : (stopped ?? summary[2].value + '.')
        }
        below={
          <>
            {e?.rulesError ? (
              <p role="alert" className="text-bad">
                Could not read the branch rules: {shortError(e.rulesError)}. Nothing merges until they can be read.
              </p>
            ) : e?.problems?.length ? (
              <div role="alert" className="text-bad">
                <p>The branch rules on GitHub do not match how this project merges, so nothing merges:</p>
                <ul className="list-disc pl-5">
                  {e.problems.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </div>
            ) : null}
 {(waiting.has('rules') || waiting.has('policy')) && <Waiting w="w-72" label="Checking the rules on GitHub" />}
            {!e && !editable && <Command>masna project set {data.project} --mode enforce</Command>}
          </>
        }
      >
        <Mark tone={summary[2].tone}>{summary[2].mark}</Mark>
        {k?.on && k.scope !== 'env' && can?.killOff && (
          <BusyButton variant="outline" disabled={busy} onClick={() => send('resume', '/api/kill', { project: k.scope === 'global' ? '*' : data.project, on: false }, 'Auto-merging resumed.')}>
            Resume auto-merging
          </BusyButton>
        )}
        {k?.on && k.scope !== 'env' && !can?.killOff && <Value>Set MASNA_DASHBOARD_PASSWORD to resume from the team dashboard, or run masna kill off</Value>}
      </SettingRow>
      {tiers.map((t) => {
        const tier = t.tier as 'low' | 'medium';
        const on = Boolean(e?.on.includes(tier));
        const policyHuman = Boolean(e?.policyAuto && e.policyAuto[tier] !== 'auto');
        return (
          <SettingRow
            key={tier}
            label={TIER_NAME[tier]}
            note={notes[tier]}
            hint={
              <>
                {policyHuman
                  ? `The repository’s rules keep ${TIER_NAME[tier].toLowerCase()} with a person (auto_merge.${tier}: human).`
                  : on
                    ? k?.on
                      ? 'Switched on, but paused while auto-merging is stopped.'
                      : 'Merges without a person.'
                    : t.graduates
                      ? 'Ready: it has earned auto-merge. It still needs a person until you switch it on.'
                      : `Needs a person. Not ready: ${t.why}.`}
                <span className="mono mt-0.5 block text-xs">
                  {t.settled} of 30 settled, {t.wouldAutoMerge} would have merged, {plural(t.objections, 'objection')} ({(t.objectionRate * 100).toFixed(1)}%), {plural(t.reverts, 'revert')}.
                </span>
              </>
            }
          >
            {waiting.has('policy') ? (
              <Waiting w="w-28" label="Reading the policy" />
            ) : policyHuman ? (
              <Value>Set in the repository’s rules</Value>
            ) : e && can?.tiers ? (
              <span className="flex flex-wrap gap-2 sm:justify-end">
                {on ? (
                  <Button type="button" variant="outline" disabled={busy} onClick={() => tierSwitch(tier, false)}>
                    <SaveLabel busy={sendingRow === tier} idle="Needs a person" />
                  </Button>
                ) : (
                  <>
                    {!t.graduates && (
                      <Button type="button" variant="ghost" disabled={busy} onClick={() => tierSwitch(tier, true, true)}>
                        Force anyway (recorded)
                      </Button>
                    )}
                    <Button type="button" variant="outline" disabled={busy} onClick={() => tierSwitch(tier, true)}>
                      <SaveLabel busy={sendingRow === tier} idle="Let it auto-merge" />
                    </Button>
                  </>
                )}
              </span>
            ) : (
              <Mark tone={on ? 'ok' : 'off'}>{on ? 'On' : 'Off'}</Mark>
            )}
          </SettingRow>
        );
      })}
      <SettingRow label="High risk" hint="Always needs a person.">
        <Mark tone="off">Off</Mark>
      </SettingRow>
      <SettingRow
        label="Rules in the repository"
        hint={
          <>
            What counts as low, medium or high risk, and who must approve, is in <span className="code text-xs">{p?.path ?? 'the policy file'}</span> on the default branch.{' '}
            {project && (
              <Link href={rulesPageHref(project)} className={TEXT_LINK}>
                Read or change it
              </Link>
            )}
            .
            {missed > 0 ? ` ${plural(missed, 'pull request')} went to a person and merged untouched: candidates for a looser rule.` : ''}
          </>
        }
        below={p?.state === 'blocked' && p.error ? <p className="text-dim">{p.error}</p> : undefined}
      >
        {p ? (
          <Mark tone={p.state === 'ready' ? 'ok' : p.state === 'waiting' ? 'you' : 'bad'}>{p.state === 'ready' ? 'In place' : p.state === 'waiting' ? 'Pull request open' : p.state === 'form' ? (p.exists ? 'Lacks its commands' : 'Not added yet') : 'Could not be read'}</Mark>
        ) : (
          <Value>{policy.error ? 'Could not be read' : 'Checking…'}</Value>
        )}
        {!policy.data && !policy.error && <Waiting w="w-24" label="Reading the policy file" />}
        {policyUrl && (
          <a href={policyUrl} target="_blank" rel="noreferrer" className={TEXT_LINK}>
            Open the file on GitHub
          </a>
        )}
        {safeHttp(p?.pr?.url) && (
          <a href={safeHttp(p?.pr?.url)!} target="_blank" rel="noreferrer" className={TEXT_LINK}>
            Pull request #{p?.pr?.number}
          </a>
        )}
        <Link href={`/p/${enc}/workflow`} className={TEXT_LINK}>
          See the rules on Workflow
        </Link>
      </SettingRow>
      {e && e.dropBacks.length > 0 && (
        <div className="py-3">
          <More label={`Sent back to a person (${e.dropBacks.length})`} open>
            <ul className="flex flex-col gap-1">
              {e.dropBacks.map((d) => (
                <li key={`${d.tier}-${d.at}`}>
                  <span className="text-dim">{ago(d.at, now)}</span> The {d.tier} level, because {d.why} (
                  <Link href={`/p/${enc}/prs/${d.pr}`} className={TEXT_LINK}>
                    #{d.pr}
                  </Link>
                  ).
                </li>
              ))}
            </ul>
          </More>
        </div>
      )}
      {e && e.recent.length > 0 && (
        <div className="py-3">
          <More label={`What auto-merge did lately (${e.recent.length})`}>
            <ul className="flex flex-col gap-1">
              {e.recent.map((ev) => (
                <li key={ev.seq}>
                  <span className="text-dim">{ago(ev.ts, now)}</span> {enforceEventText(ev.type, ev.payload)}
                </li>
              ))}
            </ul>
          </More>
        </div>
      )}
    </Section>
  );

  const revertsBlock =
    reverts.length > 0 ? (
      <div className="py-3">
        <More label={`Merges that broke the main branch (${reverts.length})`} open>
          <ul className="flex flex-col divide-y divide-line">
            {reverts.map((w) => (
              <li key={`${w.pr}-${w.mergeSha}`} className="flex flex-wrap items-baseline gap-x-3 py-1.5">
                <Link href={`/p/${enc}/prs/${w.pr}`} className="sf-tap hover:underline">
                  <span className="mono text-dim">#{w.pr}</span> {w.title}
                </Link>
                <Mark tone="bad">{WATCH_WORDS[w.status]}</Mark>
                {w.revertPr && (
                  <Link href={`/p/${enc}/prs/${w.revertPr}`} className={TEXT_LINK}>
                    revert #{w.revertPr}
                  </Link>
                )}
                {w.check && <code className="code text-xs text-dim">{w.check}</code>}
                <span className="ml-auto text-xs text-dim">{ago(w.updatedAt, now)}</span>
              </li>
            ))}
          </ul>
        </More>
      </div>
    ) : null;

  const github = (
    <Section id="github" title="GitHub" about="Who Masna is on GitHub when it works on this repository.">
      {waiting.has('github') ? (
        <SettingRow label="Acts as" hint={<Waiting w="w-72" label="Checking Masna’s App" />}>
          <Waiting w="w-32" label="Checking Masna’s App" />
        </SettingRow>
      ) : gh.via === 'app' ? (
        <SettingRow
          label="Acts as"
          hint={
            gh.installed
              ? 'Its reads, comments, branches, commits, pull requests and merges show as the bot, not as you.'
              : gh.installed === false
                ? `Masna’s App is not installed on ${data.repo} yet, so Masna cannot read or write it.`
                : `Could not check Masna’s App on ${data.repo}: ${shortError(gh.error ?? '')}`
          }
        >
          <Value code>{gh.bot ?? 'Masna’s GitHub App'}</Value>
          {gh.installed ? <Mark tone="ok">Installed</Mark> : <Mark tone={gh.installed === false ? 'bad' : 'you'}>{gh.installed === false ? 'Not installed' : 'Could not check'}</Mark>}
          {!gh.installed && gh.installUrl && (
            <Button asChild variant="outline">
              <a href={gh.installUrl} target="_blank" rel="noreferrer">
                Install on {data.repo.split('/')[0]}
              </a>
            </Button>
          )}
        </SettingRow>
      ) : (
        <SettingRow
          label="Acts with tokens"
          hint={
            <>
              Masna uses the tokens in <span className="code text-xs">{data.tokenEnv}</span>
              {data.writeTokenEnv ? (
                <>
                  {' '}
                  and <span className="code text-xs">{data.writeTokenEnv}</span>
                </>
              ) : null}
              , so what it does shows under that token’s account. Its own bot is set up once, for every project.
            </>
          }
          below={!editable ? <Command>masna github-app create</Command> : undefined}
        >
          {editable && (
            <Button asChild variant="outline">
              <Link href={`${COMPUTER_SETTINGS}#github`}>Connect GitHub</Link>
            </Button>
          )}
        </SettingRow>
      )}
    </Section>
  );

  const stop = (
    <SettingRow label="Stop auto-merging" note={notes.stop} hint="Every pull request in this project then needs a person, until you resume it.">
      {k?.on ? (
        <Value>
          Already stopped. Resume it under <a href="#gate" className={TEXT_LINK}>Auto-merge</a>
        </Value>
      ) : e && data.mode === 'enforce' && can?.killOn ? (
        <DangerButton
          disabled={busy}
          onClick={() =>
            setPending({
              title: `Stop auto-merging in ${data.project}?`,
              body: 'Every PR in this project then needs a person, until someone resumes it.',
              label: 'Stop auto-merging',
              danger: true,
              run: () => send('stop', '/api/kill', { project: data.project, on: true }, 'Auto-merging is stopped.'),
            })
          }
        >
          Stop auto-merging
        </DangerButton>
      ) : (
        <Value>Nothing to stop: Masna merges nothing here</Value>
      )}
    </SettingRow>
  );

  return (
    <SettingsPage
      scope={data.project}
      groups={groups}
      about={
        <>
          How Masna works on <span className="code text-xs">{data.repo}</span>.{' '}
          {editable ? 'Settings with a field or a switch wait for Save changes; buttons act at once.' : 'On this deployment its settings are changed in masna.yml, so they are shown here and cannot be edited.'} What holds for every project is in{' '}
          <Link href={COMPUTER_SETTINGS} className={TEXT_LINK}>
            All projects
          </Link>
          .
        </>
      }
    >
      <ProjectConfig data={data} csrf={session?.csrf ?? null} editable={editable} onSaved={reload} slots={{ overview, gate, github, stop, reverts: revertsBlock }} />

      <ConfirmDialog
        open={pending !== null}
        title={pending?.title ?? ''}
        body={pending?.body ?? ''}
        confirmLabel={pending?.label ?? 'Confirm'}
        danger={pending?.danger}
        onConfirm={async () => {
          const x = pending;
          setPending(null);
          await x?.run();
        }}
        onCancel={() => setPending(null)}
      />
    </SettingsPage>
  );
}
