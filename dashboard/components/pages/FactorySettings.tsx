'use client';

// Masna's own settings: who it is on GitHub, the credentials it reads (names only),
// who approves plans, the global kill switch and its projects.

import Link from 'next/link';
import { COMPUTER_SECTIONS, SettingsNav, type NavGroup } from '../SettingsNav';
import { EngineSection } from './Queue';
import { inlineCode } from '../../lib/sectionSpy';
import { useEffect, useState } from 'react';
import type { FactoryView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { GET_STARTED } from '../../lib/route';
import { Chip } from '../Chip';
import { ago } from '../../lib/format';
import { ConfirmDialog } from '../ConfirmDialog';
import { useSession } from '../LiveProvider';
import { State } from '../State';
import { useApi } from '../useApi';
import { useHashTarget } from '../useHashTarget';
import { Row, SettingsSection, Switch } from '../ProjectConfig';
import { desktopApp, readSwitches, type AppSwitches } from '../../lib/desktopApp';
import { useNow } from '../useNow';
import { CLAUDE_TOKEN } from '../../lib/setup';
import { ApproverForm, ClaudeSignIn, KeyForm, useSetupWork } from '../home/SetupActions';

const PAD = 'flex flex-col gap-3 px-4 py-3.5 text-[13px]';
const BTN = 'rounded-md border border-line-2 px-3 py-1.5 text-[13px] max-md:py-[11px] font-medium hover:bg-line disabled:opacity-50';
const PRIMARY = 'rounded-md bg-main px-3 py-1.5 text-[13px] max-md:py-[11px] font-medium text-on-main hover:opacity-90 disabled:opacity-50';
const INPUT = 'rounded-md border border-line-2 bg-panel px-2.5 py-1.5 text-[13px]';
const short = (m: string) => m.replace(/:\s*\{[\s\S]*$/, '').slice(0, 200);

type Pending = { title: string; body: string; label: string; danger?: boolean; run: () => Promise<void> } | null;

/** Starts GitHub's create-an-App flow with the bot name the person chose. */
export function ConnectGitHub({ csrf, onDone }: { csrf: string; onDone: () => void }) {
  const [name, setName] = useState('');
  const [org, setOrg] = useState('');
  const [existing, setExisting] = useState(false);
  const [appId, setAppId] = useState('');
  const [keyFile, setKeyFile] = useState('');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const q = new URLSearchParams();
  if (name.trim()) q.set('name', name.trim());
  if (org.trim()) q.set('org', org.trim());
  const href = `/github-app/new${q.size ? `?${q}` : ''}`;
  const badName = name.trim() !== '' && !/^[A-Za-z0-9][A-Za-z0-9 ._-]{1,33}$/.test(name.trim());

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px]">
        Give Masna its own bot on GitHub. It then reads, comments, pushes, opens PRs and merges as that bot on every project, never as you. You do this once; it works on your personal repos and on any organisation you install it on.
      </p>
      <div className="grid gap-2 sm:grid-cols-[10rem_1fr] sm:items-center">
        <label htmlFor="bot-name" className="text-[13px] font-medium">
          Bot name
        </label>
        <div className="flex flex-col gap-1">
          <input id="bot-name" className={INPUT} value={name} onChange={(e) => setName(e.target.value)} placeholder="masna-yourname (picked for you if empty)" maxLength={34} />
          <span className={`text-xs ${badName ? 'text-bad' : 'text-dim'}`}>
            {badName ? '2 to 34 letters, digits, spaces, dots, dashes or underscores.' : 'Shown on GitHub as <name>[bot]. Must be unused on GitHub; you can rename it later.'}
          </span>
        </div>
        <label htmlFor="bot-org" className="text-[13px] font-medium">
          Owned by
        </label>
        <input id="bot-org" className={INPUT} value={org} onChange={(e) => setOrg(e.target.value)} placeholder="your account (or an organisation you administer)" />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {badName ? (
          <span className={`${PRIMARY} opacity-50`}>Connect GitHub</span>
        ) : (
          <a href={href} className={PRIMARY}>
            Connect GitHub
          </a>
        )}
        <span className="text-xs text-dim">GitHub asks you to confirm, then brings you back here to install it. The key stays on this computer.</span>
      </div>

      <details open={existing} onToggle={(e) => setExisting((e.target as HTMLDetailsElement).open)} className="text-[13px]">
        <summary className="cursor-pointer text-dim">Use an App that already exists</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-[10rem_1fr] sm:items-center">
          <label htmlFor="app-id" className="text-[13px] font-medium">
            App ID
          </label>
          <input id="app-id" className={INPUT} inputMode="numeric" value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="123456 (on the App’s settings page)" />
          <label htmlFor="app-key" className="text-[13px] font-medium">
            Private key file
          </label>
          <input id="app-key" className={`${INPUT} code`} value={keyFile} onChange={(e) => setKeyFile(e.target.value)} placeholder="~/Downloads/my-app.2026-12-17.private-key.pem" />
        </div>
        <p className="mt-1 text-xs text-dim">The path of the .pem file on this computer, never the key itself. Masna checks it with GitHub before saving.</p>
        <button
          type="button"
          className={`${BTN} mt-2`}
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
        </button>
        {note && (
          <p role="status" className={`mt-1 text-[13px] ${note.ok ? 'text-dim' : 'text-bad'}`}>
            {note.text}
          </p>
        )}
      </details>
    </div>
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
    <SettingsSection id="app" title="Desktop app" aside="The same switches as in the app’s menus">
      <Row title="Notifications" hint="Tells you once about each thing that starts waiting for you, unless you are looking at Masna already.">
        <Switch label="Notifications" on={now.notify} onChange={(v) => set('notify', v)} />
      </Row>
      <Row title="Start at login" hint="Starts Masna when you log in to this computer, in the tray or menu bar, without its window.">
        <Switch label="Start at login" on={now.login} onChange={(v) => set('login', v)} />
      </Row>
    </SettingsSection>
  );
}

export function FactorySettings() {
  const [appSwitches, setAppSwitch] = useAppSwitches();
  const { session } = useSession();
  const now = useNow(30_000);
  const { data, error, reload } = useApi<FactoryView>('/api/factory', { jobs: true });
  useHashTarget(Boolean(data));
  const setup = useSetupWork();
  const [pending, setPending] = useState<Pending>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [newId, setNewId] = useState('');
  const [newRepo, setNewRepo] = useState('');

  if (error && !data) return <State kind="error" text={error} />;
  if (!data) return <State kind="loading" text="Loading settings…" layout="settings" />;

  const can = session?.can;
  const edit = Boolean(can?.config && session);
  const send = async (path: string, body: object, okText: string) => {
    if (!session) return false;
    setBusy(true);
    const r = await postAction(path, body, session.csrf);
    setBusy(false);
    setNote({ ok: r.ok, text: r.ok ? (r.note ?? okText) : `${r.title ? `${r.title}: ` : ''}${r.error ?? 'Masna refused.'}` });
    if (r.ok) reload();
    return r.ok;
  };
  const app = data.github.app;
  const needed = data.credentials.filter((c) => c.needed);
  const unused = data.credentials.filter((c) => !c.needed);

  const groups: NavGroup[] = [
    { label: 'Connections', sections: [{ id: 'github', label: 'GitHub bot' }] },
    { label: 'This computer', sections: [...COMPUTER_SECTIONS, ...(appSwitches ? [{ id: 'app', label: 'Desktop app' }] : [])] },
    // The way back to a project's own settings.
    ...(data.projects.length ? [{ label: 'Project settings', sections: data.projects.map((p) => ({ id: `p-${p.id}`, label: p.id, href: `/p/${encodeURIComponent(p.id)}/settings` })) }] : []),
  ];

  return (
    <div className="flex max-w-[978px] flex-col gap-4">
      <div>
        <h1 className="sr-only">Settings for this computer</h1>
        <p className="text-[13px] text-dim">
          These apply to every project on this computer. Saved to <span className="code break-all">{data.configFile ?? `${data.home}/masna.yml`}</span>.
          {session?.version && <> Masna {session.version}{session.inContainer ? ', from its Docker image' : ''}.</>}
          {' '}
          The setup steps are in{' '}
          <Link href={GET_STARTED} className="text-ink underline decoration-line-2 underline-offset-2">
            Get started
          </Link>
          .
        </p>
      </div>
      {note && (
        <p role="status" className={`text-[13px] ${note.ok ? 'text-dim' : 'text-bad'}`}>
          {note.text}
        </p>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[190px_minmax(0,1fr)] md:gap-7">
        <SettingsNav groups={groups} />
        <div className="flex min-w-0 flex-col gap-4">

      <SettingsSection id="github" title="GitHub bot" aside="Connections">
        <div className={PAD}>
        {app ? (
          <>
            {app.error ? (
              <p role="alert" className="text-[13px] text-bad">
                Masna has GitHub App {app.slug ?? app.appId}, but GitHub did not answer for it: {short(app.error)}
              </p>
            ) : (
              <p className="text-[13px]">
                Masna acts on GitHub as <span className="code font-medium">{app.slug}[bot]</span>
                {app.owner ? (
                  <>
                    {' '}
                    (App “{app.name}”, owned by <span className="code">{app.owner}</span>)
                  </>
                ) : null}
                . Everything it does on GitHub shows as this bot, never as you.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {app.installUrl && (
                <a href={app.installUrl} target="_blank" rel="noreferrer" className={BTN}>
                  Install on more accounts or repos
                </a>
              )}
              {app.settingsUrl && (
                <a href={app.settingsUrl} target="_blank" rel="noreferrer" className={BTN} title="Rename the bot or change its picture on GitHub; Masna picks the new name up by itself.">
                  Rename the bot or change its picture
                </a>
              )}
              <a href="/brand/bot-logo.png" download="masna-bot.png" className={BTN}>
                Download the bot’s picture
              </a>
              {edit && app.source === 'config' && (
                <button
                  type="button"
                  disabled={busy}
                  className={BTN}
                  onClick={() =>
                    setPending({
                      title: 'Stop using this GitHub App?',
                      body: 'Masna goes back to each project’s tokens, so what it does shows under their account. The App and its key file stay, so you can connect it again.',
                      label: 'Stop using it',
                      danger: true,
                      run: async () => void (await send('/api/factory/app/disconnect', {}, 'Disconnected.')),
                    })
                  }
                >
                  Disconnect
                </button>
              )}
            </div>
            <div className="flex items-center gap-3 rounded-md border border-line p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/bot-logo.png" alt="Masna's bot picture" width={48} height={48} className="rounded-lg" />
              <p className="text-xs text-dim">
                Give the bot Masna’s picture, so its comments and PRs are easy to spot: download it, then on GitHub open <strong>Rename the bot or change its picture</strong>, and under <em>Display information</em> upload it and set the badge background to <span className="mono">#14171c</span>.
              </p>
            </div>
            {app.source === 'environment' && <p className="text-xs text-dim">Set by MASNA_APP_ID and MASNA_APP_PRIVATE_KEY in Masna’s environment, so it is changed there.</p>}
            <ul className="divide-y divide-line rounded-md border border-line text-[13px]">
              {data.github.projects.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                  <Link href={`/p/${encodeURIComponent(p.id)}/settings`} className="mono hover:underline">
                    {p.id}
                  </Link>
                  <span className="code text-xs text-dim">{p.repo}</span>
                  <span className={`ml-auto text-xs ${p.installed ? 'text-ok' : 'text-you'}`}>
                    {p.installed ? 'installed' : p.installed === false ? 'not installed' : `could not check${p.error ? `: ${short(p.error)}` : ''}`}
                  </span>
                  {p.installed === false && app.installUrl && (
                    <a href={app.installUrl} target="_blank" rel="noreferrer" className="text-xs underline underline-offset-2">
                      Install on {p.repo.split('/')[0]}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : edit ? (
          <ConnectGitHub csrf={session!.csrf} onDone={reload} />
        ) : (
          <>
            <p className="text-[13px]">Masna uses each project’s token, so what it does shows under that token’s account.</p>
            <pre className="overflow-x-auto rounded-md border border-line bg-panel p-2 code text-xs">masna github-app create</pre>
          </>
        )}
        </div>
      </SettingsSection>

      <SettingsSection id="agents" title="Agents and sign-in" aside="Names only; values stay on this computer">
        <div id="you" className={`${PAD} scroll-mt-28 md:scroll-mt-6`}>
        <p className="text-[13px]">
          {data.actor ? (
            <>
              Plans you approve here are signed as <span className="code break-all">{data.actor}</span>. It comes from MASNA_USER, or your git user.email.
            </>
          ) : (
            'Masna does not know who you are, so plans cannot be approved here. Say which email you approve plans as.'
          )}
        </p>
        {!data.actor && edit && <ApproverForm onSaved={reload} />}
        <p className="text-xs text-dim">
          {data.serve.pollSeconds ? `Checks GitHub every ${data.serve.pollSeconds}s` : 'Does not poll GitHub'} · webhooks {data.serve.webhooks ? 'on' : 'off'} · dashboard password {data.serve.password ? 'on' : 'off (localhost only)'}
        </p>
        </div>
        <p id="credentials" className="scroll-mt-28 px-4 py-3 text-xs text-dim md:scroll-mt-6">
          {edit ? 'Save the missing ones here. They go in ' : 'Put the missing ones in '}
          <span className="code break-all">{data.home}/.env</span>{edit ? '' : <>, one <span className="code">NAME=value</span> per line, then restart Masna</>}. That file stays on this computer, only you can read it, and variables exported in your shell win over it. Only names are shown here; values never leave Masna.
        </p>
        <ul className="divide-y divide-line text-[13px]">
          {needed.map((c) => (
            <li key={c.name} className="grid gap-x-6 gap-y-2 px-4 py-3 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
              <span className="flex flex-col gap-0.5">
                <span className="code font-medium">{c.name}</span>
                <span className="text-dim">
                  {c.purpose}
                  {c.projects.length ? ` · ${c.projects.join(', ')}` : ''}
                </span>
              </span>
              <span className="flex flex-col items-start gap-1.5">
                <Chip tone={c.set ? 'ok' : 'bad'}>{c.set ? 'Set' : 'Not set'}</Chip>
                {edit && !c.set && c.canSave && (c.name === CLAUDE_TOKEN ? <ClaudeSignIn {...setup} onSaved={reload} /> : <KeyForm name={c.name} onSaved={reload} />)}
                {c.howTo && (
                  <details className="text-xs text-dim" open={!c.set}>
                    <summary className="cursor-pointer">How to make it with only the access Masna needs</summary>
                    <p className="mt-1">{inlineCode(c.howTo).map((p, i) => (p.code ? <code key={i} className="code rounded bg-panel px-1 py-0.5 text-ink">{p.text}</code> : <span key={i}>{p.text}</span>))}</p>
                  </details>
                )}
              </span>
            </li>
          ))}
          {needed.length === 0 && <li className="px-4 py-4 text-dim">Nothing is needed yet.</li>}
        </ul>
        {unused.length > 0 && (
          <details className="px-4 py-3 text-[13px]">
            <summary className="cursor-pointer text-xs text-dim">Not needed now ({unused.length})</summary>
            <ul className="mt-1 flex flex-col gap-0.5">
              {unused.map((c) => (
                <li key={c.name}>
                  <span className="code">{c.name}</span> <span className="text-dim">{c.purpose}</span> <span className="text-xs text-dim">({c.set ? 'set' : 'not set'})</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </SettingsSection>

      <EngineSection editable={Boolean(session?.can.config)} />

      <SettingsSection id="projects" title="Projects">
        <div className={PAD}>
        <ul className="divide-y divide-line rounded-md border border-line text-[13px]">
          {data.projects.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 px-3 py-2">
              <Link href={`/p/${encodeURIComponent(p.id)}/settings`} className="mono hover:underline">
                {p.id}
              </Link>
              <span className="code text-xs text-dim">{p.repo}</span>
              <span className="ml-auto text-xs text-dim">
                {p.mode}
                {p.pipeline ? ' · pipeline on' : ''}
              </span>
            </li>
          ))}
          {data.projects.length === 0 && <li className="px-3 py-2 text-dim">No projects yet.</li>}
        </ul>
        {edit && (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await send('/api/factory/projects', { id: newId.trim(), repo: newRepo.trim() }, 'Added.')) {
                setNewId('');
                setNewRepo('');
              }
            }}
          >
            <label className="flex flex-col gap-1 text-xs text-dim">
              Name
              <input className={`${INPUT} code w-36`} value={newId} onChange={(e) => setNewId(e.target.value.toLowerCase())} placeholder="web" />
            </label>
            <label className="flex flex-1 flex-col gap-1 text-xs text-dim">
              Repo
              <input className={`${INPUT} code`} value={newRepo} onChange={(e) => setNewRepo(e.target.value)} placeholder="owner/name" />
            </label>
            <button type="submit" disabled={busy || !newId.trim() || !newRepo.trim()} className={BTN}>
              Add project
            </button>
          </form>
        )}
        {edit && <p className="text-xs text-dim">New projects start in observe mode: Masna judges their PRs and writes nothing to GitHub until you change it on the project’s Settings page.</p>}
        </div>
        {data.kill && (
          <Row id="stop" wide title="Auto-merging, every project" hint="Sends every PR, in every project, to a person until you resume it.">
          <div className="flex flex-col items-start gap-3 text-[13px]">
            <p>
              {data.kill.on
                ? data.kill.scope === 'env'
                  ? 'Stopped by MASNA_KILL_SWITCH. Every PR needs a person until it is unset.'
                  : `Stopped${data.kill.by ? ` by ${data.kill.by}` : ''}${data.kill.at ? ` ${ago(data.kill.at, now)}` : ''}. Every PR needs a person.`
                : 'On where a project switched tiers on. Stop it here to send every PR, in every project, to a person.'}
            </p>
            {data.kill.on
              ? data.kill.scope !== 'env' &&
                can?.killOff && (
                  <button type="button" disabled={busy} className={BTN} onClick={() => send('/api/kill', { project: '*', on: false }, 'Auto-merging resumed.')}>
                    Resume auto-merging
                  </button>
                )
              : can?.killOn && (
                  <button
                    type="button"
                    disabled={busy}
                    className="rounded-md border border-bad px-3 py-1.5 text-[13px] font-medium text-bad hover:bg-bad-bg"
                    onClick={() =>
                      setPending({
                        title: 'Stop auto-merging everywhere?',
                        body: 'Every PR in every project then needs a person, until you resume it.',
                        label: 'Stop auto-merging',
                        danger: true,
                        run: async () => void (await send('/api/kill', { project: '*', on: true }, 'Auto-merging is stopped everywhere.')),
                      })
                    }
                  >
                    Stop auto-merging everywhere
                  </button>
                )}
          </div>
          </Row>
        )}
      </SettingsSection>

      {appSwitches && <DesktopAppSection now={appSwitches} set={setAppSwitch} />}

        </div>
      </div>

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
    </div>
  );
}
