'use client';

// The settings that hold for every project on this computer: where Masna lives and what it runs
// on, the sign-ins and keys it reads (names only), who it is on GitHub, the queue and its limits,
// the projects, the desktop app's switches, and the stop switch for every project.

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { FactoryView, QueueView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { desktopApp, readSwitches, type AppSwitches } from '../../lib/desktopApp';
import { ago } from '../../lib/format';
import { GET_STARTED } from '../../lib/route';
import { TourLink } from '../tour/TourLink';
import { inlineCode } from '../../lib/sectionSpy';
import { answerOf, GLOBAL_SECTIONS, shortError, type Answer } from '../../lib/settings';
import { CLAUDE_TOKEN } from '../../lib/setup';
import { ConfirmDialog } from '../ConfirmDialog';
import { ApproverForm, BuildImage, ClaudeSignIn, KeyForm, useSetupWork } from '../home/SetupActions';
import { useProjects, useSession } from '../LiveProvider';
import type { NavGroup } from '../SettingsNav';
import { Command, DangerButton, Feedback, FIELD, Group, Mark, More, Section, SettingRow, SettingsPage, Switch, TEXT_LINK, Value } from '../settings/parts';
import { State } from '../State';
import { Button } from '../ui/button';
import { useApi } from '../useApi';
import { useHashTarget } from '../useHashTarget';
import { useNow } from '../useNow';
import { QueueSection } from './Queue';
import { BusyButton } from '../Saving';

type Pending = { title: string; body: string; label: string; danger?: boolean; run: () => Promise<void> } | null;

/** Starts GitHub's create-an-App flow with the bot name the person chose, or takes an App that exists. */
function ConnectGitHub({ csrf, onDone }: { csrf: string; onDone: () => void }) {
  const [name, setName] = useState('');
  const [org, setOrg] = useState('');
  const [appId, setAppId] = useState('');
  const [keyFile, setKeyFile] = useState('');
  const [note, setNote] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  const q = new URLSearchParams();
  if (name.trim()) q.set('name', name.trim());
  if (org.trim()) q.set('org', org.trim());
  const href = `/github-app/new${q.size ? `?${q}` : ''}`;
  const badName = name.trim() !== '' && !/^[A-Za-z0-9][A-Za-z0-9 ._-]{1,33}$/.test(name.trim());

  return (
    <>
      <SettingRow
        label="Bot name"
        htmlFor="bot-name"
        hint={badName ? <span className="text-bad">2 to 34 letters, digits, spaces, dots, dashes or underscores.</span> : 'Shown on GitHub as <name>[bot]. Empty picks one for you; you can rename it later.'}
      >
        <input id="bot-name" className={`${FIELD} w-64`} value={name} onChange={(e) => setName(e.target.value)} placeholder="masna-yourname" maxLength={34} aria-invalid={badName} />
      </SettingRow>
      <SettingRow label="Owned by" htmlFor="bot-org" hint="Your account, or an organisation you administer.">
        <input id="bot-org" className={`${FIELD} w-64`} value={org} onChange={(e) => setOrg(e.target.value)} placeholder="your account" />
      </SettingRow>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
        {badName ? (
          <Button type="button" disabled>
            Connect GitHub
          </Button>
        ) : (
          <Button asChild>
            <a href={href}>Connect GitHub</a>
          </Button>
        )}
        <span className="min-w-0 flex-1 basis-60 text-dim">GitHub asks you to confirm, then brings you back here to install it. The key stays on this computer.</span>
      </div>
      <div className="py-3">
        <More label="Use an App that already exists">
          <div className="grid max-w-md gap-x-3 gap-y-2 sm:grid-cols-[8rem_minmax(0,1fr)] sm:items-center">
            <label htmlFor="app-id" className="font-medium">
              App ID
            </label>
            <input id="app-id" className={FIELD} inputMode="numeric" value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="123456" />
            <label htmlFor="app-key" className="font-medium">
              Private key file
            </label>
            <input id="app-key" className={`${FIELD} code`} value={keyFile} onChange={(e) => setKeyFile(e.target.value)} placeholder="~/Downloads/my-app.private-key.pem" />
          </div>
          <p className="text-dim">The App ID is on the App’s settings page. Give the path of the .pem file on this computer, never the key itself. Masna checks both with GitHub before saving.</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              disabled={busy || !appId.trim() || !keyFile.trim()}
              onClick={async () => {
                setBusy(true);
                const r = await postAction('/api/factory/app/existing', { appId: appId.trim(), keyFile: keyFile.trim() }, csrf);
                setBusy(false);
                setNote({ ok: r.ok, text: r.ok ? (r.note ?? 'Connected.') : (r.error ?? 'Not connected.') });
                if (r.ok) onDone();
              }}
            >
              Connect this App
            </Button>
            <Feedback note={note} />
          </div>
        </More>
      </div>
    </>
  );
}

/** The app's own two switches, as its menus have them; null in a browser, where there is no app to ask. */
function useAppSwitches(): [AppSwitches | null, (name: keyof AppSwitches, on: boolean) => void] {
  const [now, setNow] = useState<AppSwitches | null>(null);
  useEffect(() => {
    const app = desktopApp(window);
    if (!app) return;
    let gone = false;
    const take = (v: unknown) => {
      const s = readSwitches(v);
      if (s && !gone) setNow(s);
    };
    const look = () => void app.switches().then(take, () => {});
    look();
    // The app's menus change them too, and so can the computer's own settings while the window is away.
    const stop = app.onSwitches(take);
    window.addEventListener('focus', look);
    return () => {
      gone = true;
      stop();
      window.removeEventListener('focus', look);
    };
  }, []);
  const set = (name: keyof AppSwitches, on: boolean) => {
    // The app answers with what holds now, which is the old value when the computer refused.
    void desktopApp(window)
      ?.setSwitch(name, on)
      .then((v) => {
        const s = readSwitches(v);
        if (s) setNow(s);
      }, () => {});
  };
  return [now, set];
}

function DesktopAppSection({ now, set }: { now: AppSwitches; set: (name: keyof AppSwitches, on: boolean) => void }) {
  return (
    <Section id="app" title="Desktop app" about="The same two switches as in the app’s menus. They take effect at once.">
      <SettingRow label="Notifications" hint="Tells you once about each thing that starts waiting for you, unless you are looking at Masna already.">
        <Switch label="Notifications" on={now.notify} onChange={(v) => set('notify', v)} />
      </SettingRow>
      <SettingRow label="Start at login" hint="Starts Masna when you log in to this computer, in the tray or menu bar, without its window.">
        <Switch label="Start at login" on={now.login} onChange={(v) => set('login', v)} />
      </SettingRow>
    </Section>
  );
}

const MODE_WORDS: Record<string, string> = { observe: 'Watches only', advisory: 'Comments on pull requests', enforce: 'Merges what the rules allow' };

/**
 * Whether this computer has the "Stop auto-merging" section, as last read: it is part of the
 * answer, so the section list drawn before the answer uses what was true the last time. It starts
 * as true, the usual case, so the list does not grow a line when the answer comes.
 */
let stopSection = true;

export function FactorySettings() {
  const [appSwitches, setAppSwitch] = useAppSwitches();
  const { session } = useSession();
  const known = useProjects();
  const now = useNow(30_000);
  const { data, error, reload } = useApi<FactoryView>('/api/factory', { jobs: true });
  const queue = useApi<QueueView>('/api/queue', { jobs: true, runs: true });
  useHashTarget(Boolean(data));
  const setup = useSetupWork();
  const [pending, setPending] = useState<Pending>(null);
  // What the engine answered, kept at the row that asked.
  const [notes, setNotes] = useState<Record<string, Answer>>({});
  const [busy, setBusy] = useState(false);
  const [newId, setNewId] = useState('');
  const [newRepo, setNewRepo] = useState('');

  if (error && !data) return <State kind="error" text={error} />;
  if (data) stopSection = Boolean(data.kill);
  // The sections need no data, and the projects are already known to the sidebar: the frame and
  // the section list are drawn at once, as they will stay.
  if (!data)
    return (
      <SettingsPage
        key="loading"
        scope="All projects"
        loading
        groups={[
          { label: 'All projects', sections: GLOBAL_SECTIONS.filter((x) => (x.id !== 'app' || appSwitches) && (x.id !== 'stop' || stopSection)) },
          ...(known?.length ? [{ label: 'One project', sections: known.map((p) => ({ id: `p-${p.id}`, label: p.id, href: `/p/${encodeURIComponent(p.id)}/settings` })) }] : []),
        ]}
      />
    );

  const can = session?.can;
  const edit = Boolean(can?.config && session);
  const send = async (row: string, path: string, body: object, okText: string) => {
    if (!session) return false;
    setBusy(true);
    const r = await postAction(path, body, session.csrf);
    setBusy(false);
    setNotes((n) => ({ ...n, [row]: answerOf(r, okText) }));
    if (r.ok) reload();
    return r.ok;
  };
  const app = data.github.app;
  const needed = data.credentials.filter((c) => c.needed || c.offer);
  const unused = data.credentials.filter((c) => !c.needed && !c.offer);
  const docker = queue.data?.machine.docker;
  const stacks = [...new Set((setup.work?.projects ?? []).filter((p) => !p.ownImage).map((p) => p.stack ?? 'node'))];
  const kill = data.kill;

  const groups: NavGroup[] = [
    { label: 'All projects', sections: GLOBAL_SECTIONS.filter((x) => (x.id !== 'app' || appSwitches) && (x.id !== 'stop' || kill)) },
    // The way to a project's own settings.
    ...(data.projects.length ? [{ label: 'One project', sections: data.projects.map((p) => ({ id: `p-${p.id}`, label: p.id, href: `/p/${encodeURIComponent(p.id)}/settings` })) }] : []),
  ];

  return (
    <SettingsPage
      scope="All projects"
      groups={groups}
      about={
        <>
          These settings hold for every project on this computer. What one project does is in that project’s settings. The first steps are in{' '}
          <Link href={GET_STARTED} className={TEXT_LINK}>
            Get started
          </Link>
          . <TourLink className={TEXT_LINK}>Take the tour</TourLink>
        </>
      }
    >
      <Section id="computer" title="This computer" about="Where Masna keeps its files and what it runs on.">
        <SettingRow label="Masna’s folder" hint={<>Settings are saved to <span className="code text-xs break-all">{data.configFile ?? `${data.home}/masna.yml`}</span>.</>}>
          <Value code>{data.home}</Value>
        </SettingRow>
        {session?.version && (
          <SettingRow label="Version">
            <Value>
              Masna {session.version}
              {session.inContainer ? ', from its Docker image' : ''}
            </Value>
          </SettingRow>
        )}
        <SettingRow label="Docker" hint="Agents run in Docker containers, so nothing starts without it.">
          {queue.data ? (
            docker ? (
              <Mark tone="ok">
                Running, with {docker.cpus} CPUs and {docker.memoryGb} GB
              </Mark>
            ) : (
              <Mark tone="bad">Not running</Mark>
            )
          ) : (
            <Value>{queue.error ? 'Could not check' : 'Checking…'}</Value>
          )}
        </SettingRow>
        {edit && (
          <SettingRow label="Agents’ image" hint={`The image agents run in${stacks.length ? `, with the toolchain${stacks.length === 1 ? '' : 's'} your projects use (${stacks.join(', ')})` : ''}. Build it again after a toolchain change.`}>
            <BuildImage {...setup} />
          </SettingRow>
        )}
        <SettingRow
          id="you"
          label="You approve plans as"
          hint={data.actor ? 'From MASNA_USER, or your git user.email.' : 'Masna does not know who you are, so plans cannot be approved here. Say which email you approve plans as.'}
          below={!data.actor && edit ? <ApproverForm onSaved={reload} /> : undefined}
        >
          {data.actor ? <Value code>{data.actor}</Value> : <Mark tone="bad">Not known</Mark>}
        </SettingRow>
        <SettingRow label="Watching GitHub" hint="Set when Masna starts, with masna serve.">
          <Value>
            {data.serve.pollSeconds ? `Checks every ${data.serve.pollSeconds}s` : 'Does not check on a timer'}, webhooks {data.serve.webhooks ? 'on' : 'off'}
          </Value>
        </SettingRow>
        <SettingRow label="Dashboard password" hint="Set with MASNA_DASHBOARD_PASSWORD when Masna starts.">
          <Value>{data.serve.password ? 'On' : 'Off: only this computer can open the dashboard'}</Value>
        </SettingRow>
      </Section>

      <Section
        id="agents"
        title="Sign-in and keys"
        about={
          <span id="credentials" className="scroll-mt-28 md:scroll-mt-6">
            The agents’ sign-in and the keys your projects name. {edit ? 'Saved to ' : 'Put the missing ones in '}
            <span className="code text-xs break-all">{data.home}/.env</span>
            {edit ? '' : <>, one <span className="code text-xs">NAME=value</span> per line, then restart Masna</>}, which only you can read. Only names are shown here; values never leave this computer.
          </span>
        }
      >
        {needed.map((c) => (
          <SettingRow
            key={c.name}
            label={<span className="code text-xs break-all">{c.name}</span>}
            hint={`${c.purpose.charAt(0).toUpperCase()}${c.purpose.slice(1)}${c.projects.length ? `, for ${c.projects.join(' and ')}` : ''}.`}
            below={
              (edit && !c.set && c.canSave) || c.howTo ? (
                <>
                  {edit && !c.set && c.canSave && (c.name === CLAUDE_TOKEN ? <ClaudeSignIn {...setup} onSaved={reload} /> : <KeyForm name={c.name} compact onSaved={reload} />)}
                  {c.howTo && (
                    <More label="How to make it with only the access Masna needs">
                      <p className="max-w-[70ch] text-dim">
                        {inlineCode(c.howTo).map((p, i) =>
                          p.code ? (
                            <code key={i} className="code text-xs text-ink">
                              {p.text}
                            </code>
                          ) : (
                            <span key={i}>{p.text}</span>
                          ),
                        )}
                      </p>
                    </More>
                  )}
                </>
              ) : undefined
            }
          >
            <Mark tone={c.set ? 'ok' : c.needed ? 'bad' : 'off'}>{c.set ? 'Set' : 'Not set'}</Mark>
          </SettingRow>
        ))}
        {needed.length === 0 && <p className="py-3 text-dim">Nothing is needed yet.</p>}
        {unused.length > 0 && (
          <div className="py-3">
            <More label={`Not needed now (${unused.length})`}>
              <ul className="flex flex-col gap-1">
                {unused.map((c) => (
                  <li key={c.name} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="code text-xs">{c.name}</span>
                    <span className="text-dim">
                      {c.purpose}, {c.set ? 'set' : 'not set'}
                    </span>
                  </li>
                ))}
              </ul>
            </More>
          </div>
        )}
      </Section>

      <Section
        id="github"
        title="GitHub"
        about={
          app
            ? 'Masna has its own bot on GitHub. Everything it does there shows as the bot, never as you.'
            : 'Give Masna its own bot on GitHub. It then reads, comments, pushes, opens pull requests and merges as that bot on every project, never as you. You do this once.'
        }
      >
        {app ? (
          <>
            <SettingRow
              label="Acts as"
              hint={
                app.error ? (
                  <span className="text-bad">GitHub did not answer for this App: {shortError(app.error, 200)}</span>
                ) : app.owner ? (
                  <>
                    App “{app.name}”, owned by <span className="code text-xs">{app.owner}</span>.
                  </>
                ) : undefined
              }
            >
              <Value code>{app.slug ? `${app.slug}[bot]` : `App ${app.appId}`}</Value>
              {app.source === 'environment' && <Value>Set in MASNA_APP_ID and MASNA_APP_PRIVATE_KEY, so it is changed there</Value>}
            </SettingRow>
            {(app.installUrl || app.settingsUrl) && (
              <SettingRow label="On GitHub" hint="Masna picks up a new name by itself.">
                <span className="flex flex-wrap gap-2 sm:justify-end">
                  {app.installUrl && (
                    <Button asChild variant="outline">
                      <a href={app.installUrl} target="_blank" rel="noreferrer">
                        Install on more accounts or repos
                      </a>
                    </Button>
                  )}
                  {app.settingsUrl && (
                    <Button asChild variant="outline">
                      <a href={app.settingsUrl} target="_blank" rel="noreferrer">
                        Rename the bot or change its picture
                      </a>
                    </Button>
                  )}
                </span>
              </SettingRow>
            )}
            <SettingRow label="Masna’s picture for the bot" hint="So its comments and pull requests are easy to spot.">
              <Button asChild variant="outline">
                <a href="/brand/bot-logo.png" download="masna-bot.png">
                  Download the bot’s picture
                </a>
              </Button>
              <More label="How to set it">
                <p className="flex max-w-[52ch] items-start gap-3 text-left text-dim">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/brand/bot-logo.png" alt="Masna's bot picture" width={36} height={36} className="shrink-0 rounded-md" />
                  <span>
                    Download it, then on GitHub open “Rename the bot or change its picture”. Under Display information upload it and set the badge background to <span className="code text-xs">#14171c</span>.
                  </span>
                </p>
              </More>
            </SettingRow>
            <Group label="Installed on" />
            {data.github.projects.map((p) => (
              <SettingRow
                key={p.id}
                label={
                  <Link href={`/p/${encodeURIComponent(p.id)}/settings#github`} className="sf-tap hover:underline">
                    {p.id}
                  </Link>
                }
                hint={<span className="code text-xs">{p.repo}</span>}
              >
                {p.installed ? <Mark tone="ok">Installed</Mark> : p.installed === false ? <Mark tone="bad">Not installed</Mark> : <Mark tone="you">Could not check{p.error ? `: ${shortError(p.error, 200)}` : ''}</Mark>}
                {p.installed === false && app.installUrl && (
                  <a href={app.installUrl} target="_blank" rel="noreferrer" className={TEXT_LINK}>
                    Install on {p.repo.split('/')[0]}
                  </a>
                )}
              </SettingRow>
            ))}
            {edit && app.source === 'config' && (
              <SettingRow label="Stop using this App" hint="Masna goes back to each project’s tokens. The App and its key file stay, so you can connect it again." note={notes.app}>
                <DangerButton
                  disabled={busy}
                  onClick={() =>
                    setPending({
                      title: 'Stop using this GitHub App?',
                      body: 'Masna goes back to each project’s tokens, so what it does shows under their account. The App and its key file stay, so you can connect it again.',
                      label: 'Stop using it',
                      danger: true,
                      run: async () => void (await send('app', '/api/factory/app/disconnect', {}, 'Disconnected.')),
                    })
                  }
                >
                  Disconnect
                </DangerButton>
              </SettingRow>
            )}
          </>
        ) : edit ? (
          <ConnectGitHub csrf={session!.csrf} onDone={reload} />
        ) : (
          <SettingRow stack label="Not connected" hint="Masna uses each project’s token, so what it does shows under that token’s account. To give it its own bot, run this once:">
            <Command>masna github-app create</Command>
          </SettingRow>
        )}
      </Section>

      <QueueSection data={queue.data} error={queue.error} reload={queue.reload} editable={Boolean(session?.can.config)} />

      <Section id="projects" title="Projects" about="The repositories Masna works on. Each has its own settings.">
        {data.projects.map((p) => (
          <SettingRow
            key={p.id}
            label={
              <Link href={`/p/${encodeURIComponent(p.id)}/settings`} className="sf-tap hover:underline">
                {p.id}
              </Link>
            }
            hint={<span className="code text-xs break-all">{p.repo}</span>}
          >
            <Value>
              {MODE_WORDS[p.mode] ?? p.mode}, tasks {p.pipeline ? 'on' : 'off'}
            </Value>
            <Link href={`/p/${encodeURIComponent(p.id)}/settings`} className={TEXT_LINK}>
              Open its settings
            </Link>
          </SettingRow>
        ))}
        {data.projects.length === 0 && <p className="py-3 text-dim">No projects yet.</p>}
        {edit && (
          <SettingRow stack label="Add a project" hint="A new project starts watching only: Masna judges its pull requests and writes nothing to GitHub until you change that in the project’s settings." note={notes.add}>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await send('add', '/api/factory/projects', { id: newId.trim(), repo: newRepo.trim() }, 'Added.')) {
                  setNewId('');
                  setNewRepo('');
                }
              }}
            >
              <label className="flex flex-col gap-1 text-xs text-dim">
                Name
                <input className={`${FIELD} code w-36`} value={newId} onChange={(e) => setNewId(e.target.value.toLowerCase())} placeholder="web" />
              </label>
              <label className="flex min-w-0 flex-1 basis-48 flex-col gap-1 text-xs text-dim">
                Repo
                <input className={`${FIELD} code`} value={newRepo} onChange={(e) => setNewRepo(e.target.value)} placeholder="owner/name" />
              </label>
              <Button type="submit" variant="outline" disabled={busy || !newId.trim() || !newRepo.trim()}>
                Add project
              </Button>
            </form>
          </SettingRow>
        )}
      </Section>

      {appSwitches && <DesktopAppSection now={appSwitches} set={setAppSwitch} />}

      {kill && (
        <Section id="stop" title="Stop auto-merging" about="The switch for when something looks wrong: it sends every pull request, in every project, to a person until you resume.">
          <SettingRow
            label={kill.on ? 'Auto-merging is stopped' : 'Auto-merging is allowed'}
            hint={
              kill.on
                ? kill.scope === 'env'
                  ? 'Stopped by MASNA_KILL_SWITCH. Every pull request needs a person until it is unset.'
                  : `Stopped${kill.by ? ` by ${kill.by}` : ''}${kill.at ? ` ${ago(kill.at, now)}` : ''}. Every pull request needs a person.`
                : 'It happens where a project switched a risk level on.'
            }
            note={notes.kill}
          >
            {kill.on ? (
              kill.scope === 'env' ? (
                <Value>Set in MASNA_KILL_SWITCH</Value>
              ) : (
                can?.killOff && (
                  <BusyButton variant="outline" disabled={busy} onClick={() => send('kill', '/api/kill', { project: '*', on: false }, 'Auto-merging resumed.')}>
                    Resume auto-merging
                  </BusyButton>
                )
              )
            ) : (
              can?.killOn && (
                <DangerButton
                  disabled={busy}
                  onClick={() =>
                    setPending({
                      title: 'Stop auto-merging everywhere?',
                      body: 'Every PR in every project then needs a person, until you resume it.',
                      label: 'Stop auto-merging',
                      danger: true,
                      run: async () => void (await send('kill', '/api/kill', { project: '*', on: true }, 'Auto-merging is stopped everywhere.')),
                    })
                  }
                >
                  Stop auto-merging everywhere
                </DangerButton>
              )
            )}
          </SettingRow>
        </Section>
      )}

      <ConfirmDialog
        open={pending !== null}
        title={pending?.title ?? ''}
        body={pending?.body ?? ''}
        confirmLabel={pending?.label ?? 'Confirm'}
        danger={pending?.danger}
        onConfirm={async () => {
          const p = pending;
          setPending(null);
          await p?.run();
        }}
        onCancel={() => setPending(null)}
      />
    </SettingsPage>
  );
}
