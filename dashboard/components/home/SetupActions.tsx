'use client';

// The buttons and small forms of setup, for the Get started card and the Settings page: build the
// agents' image, sign in to Claude, save a key, turn the pipeline on, add the policy file, say who approves plans.
// The engine does the work and keeps its state, so a reload or a second tab shows the same.

import { ExternalLink, GitPullRequest, Loader2 } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import type { ImageBuildView, PolicyFileView, SetupWorkView } from '@api/types.ts';
import { postAction } from '../../lib/api';
import { buildLabel, CLAUDE_TOKEN, policyIntro, since } from '../../lib/setup';
import { useSession } from '../LiveProvider';
import { useApi } from '../useApi';
import { useNow } from '../useNow';

const BTN = 'inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-bg px-3 text-sm font-medium hover:bg-raise disabled:opacity-50 disabled:hover:bg-bg';
const PRIMARY = 'inline-flex h-8 items-center gap-1.5 rounded-md bg-ink px-3 text-sm font-semibold text-bg hover:opacity-90 disabled:opacity-50';
const INPUT = 'h-8 min-w-0 rounded-md border border-line bg-bg px-2.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-st-working/40';

const active = (w: SetupWorkView | null) => w?.build?.status === 'running' || Boolean(w?.signIn && !['done', 'failed'].includes(w.signIn.status));

export interface SetupWork {
  work: SetupWorkView | null;
  reload: () => Promise<void>;
}

/** The setup work the engine does now. Live events say when to look; while something runs it also looks by itself. */
export function useSetupWork(): SetupWork {
  const { data, reload } = useApi<SetupWorkView>('/api/setup/work', { setup: true });
  const on = active(data);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => void reload(), 2000);
    return () => clearInterval(t);
  }, [on, reload]);
  return { work: data, reload };
}

/** One request at a time, with its error kept next to the button that sent it. */
function useSend(after?: () => Promise<void> | void) {
  const { session, reload } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (path: string, body: object = {}): Promise<boolean> => {
    if (!session || busy) return false;
    setBusy(true);
    setError(null);
    const r = await postAction(path, body, session.csrf);
    if (r.ok) await after?.();
    else {
      setError(r.error ?? 'Masna refused.');
      if (r.status === 403) reload();
    }
    setBusy(false);
    return r.ok;
  };
  return { busy, error, send };
}

function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-sm break-words text-st-stuck">
      {children}
    </p>
  );
}

function Spinner() {
  return <Loader2 aria-hidden className="size-3.5 shrink-0 motion-safe:animate-spin" />;
}

function BuildProgress({ build }: { build: ImageBuildView }) {
  const now = useNow(1000);
  const { title, detail } = buildLabel(build);
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md border border-line bg-bg px-3 py-2">
      <p role="status" className="flex items-center gap-2 text-sm font-medium">
        <Spinner />
        {title}
      </p>
      {detail && <p className="code truncate text-xs text-dim" title={detail}>{detail}</p>}
      <p className="text-xs text-dim">{since(build.startedAt, now)} so far. The first build takes a few minutes; you can leave this page.</p>
    </div>
  );
}

function DockerLog({ text }: { text: string }) {
  return (
    <details className="w-full min-w-0 text-xs">
      <summary className="cursor-pointer text-dim hover:text-ink">What Docker said</summary>
      <pre className="code mt-1.5 max-h-56 overflow-auto rounded-md border border-line bg-bg p-2.5 whitespace-pre-wrap break-words" tabIndex={0}>
        {text}
      </pre>
    </details>
  );
}

export function BuildImage({ work, reload }: SetupWork) {
  const { busy, error, send } = useSend(reload);
  const build = work?.build ?? null;
  if (build?.status === 'running') return <BuildProgress build={build} />;
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <button type="button" disabled={busy || !work} onClick={() => void send('/api/setup/build-image')} className={BTN}>
        {busy && <Spinner />}
        {build?.status === 'failed' ? 'Build again' : 'Build the image'}
      </button>
      {error && <Problem>{error}</Problem>}
      {!error && build?.status === 'failed' && (
        <div className="flex w-full min-w-0 flex-col gap-1.5">
          <Problem>{build.error}</Problem>
          {build.log && <DockerLog text={build.log} />}
        </div>
      )}
    </div>
  );
}

/** A masked field for one key. What is typed is sent once and forgotten. */
export function KeyForm({ name, label, hint, onSaved }: { name: string; label?: string; hint?: ReactNode; onSaved?: () => Promise<void> | void }) {
  const id = useId();
  const [value, setValue] = useState('');
  const { busy, error, send } = useSend(onSaved);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await send('/api/setup/key', { name, value })) setValue('');
  };
  return (
    <form onSubmit={submit} className="flex w-full min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-xs text-dim">
        {label ?? (
          <>
            Paste <span className="code text-ink">{name}</span>
          </>
        )}
      </label>
      <div className="flex max-w-md gap-2">
        <input id={id} type="password" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" className={`${INPUT} flex-1`} value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={Boolean(error)} aria-describedby={`${id}-hint`} />
        <button type="submit" disabled={busy || !value.trim()} className={BTN}>
          {busy && <Spinner />}
          Save
        </button>
      </div>
      <p id={`${id}-hint`} className="text-xs text-dim">
        {hint ?? 'It is stored in your Masna folder on this computer and never shown again.'}
      </p>
      {error && <Problem>{error}</Problem>}
    </form>
  );
}

function CodeForm({ url, checking, error, reload, cancel }: { url: string; checking: boolean; error: string | null; reload: () => Promise<void>; cancel: ReactNode }) {
  const id = useId();
  const [code, setCode] = useState('');
  const { busy, error: refused, send } = useSend(reload);
  // A code works once: a refused one is of no more use.
  useEffect(() => {
    if (error) setCode('');
  }, [error]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send('/api/setup/claude/code', { code });
  };
  const waiting = busy || checking;
  return (
    <form onSubmit={submit} className="flex min-w-0 flex-col gap-3 rounded-md border border-line bg-bg px-3 py-3">
      <div className="flex flex-col items-start gap-1.5">
        <span className="text-sm">1. Sign in to Claude in your browser. It gives you a code.</span>
        <a href={url} target="_blank" rel="noreferrer" className={BTN}>
          Open the sign-in page
          <ExternalLink aria-hidden className="size-3.5" />
        </a>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-sm">
          2. Paste the code here.
        </label>
        <div className="flex max-w-md flex-wrap gap-2">
          <input id={id} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} disabled={waiting} className={`${INPUT} code flex-1 basis-48`} value={code} onChange={(e) => setCode(e.target.value)} aria-invalid={Boolean(refused || error)} />
          <button type="submit" disabled={waiting || !code.trim()} className={PRIMARY}>
            {waiting && <Spinner />}
            {waiting ? 'Checking…' : 'Finish sign-in'}
          </button>
          {cancel}
        </div>
        {(refused || error) && <Problem>{refused ?? error}</Problem>}
      </div>
    </form>
  );
}

/** Signs the agents in to Claude, with pasting a token as the way that always works. */
export function ClaudeSignIn({ work, reload, onSaved }: SetupWork & { onSaved?: () => Promise<void> | void }) {
  const start = useSend(reload);
  const stop = useSend(reload);
  const s = work?.signIn ?? null;
  const cancel = (
    <button type="button" disabled={stop.busy} onClick={() => void stop.send('/api/setup/claude/cancel')} className="h-8 rounded-md px-2.5 text-sm text-dim hover:bg-raise hover:text-ink disabled:opacity-50">
      Cancel
    </button>
  );
  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      {!s || s.status === 'failed' || s.status === 'done' ? (
        <div className="flex flex-col items-start gap-2">
          <button type="button" disabled={start.busy || !work} onClick={() => void start.send('/api/setup/claude/start')} className={BTN}>
            {start.busy && <Spinner />}
            Sign in to Claude
          </button>
          {(start.error ?? s?.error) && <Problem>{start.error ?? s?.error}</Problem>}
          {s?.status === 'failed' && work?.build?.status === 'failed' && work.build.error === s.error && work.build.log && <DockerLog text={work.build.log} />}
          {!s && !start.error && <p className="text-xs text-dim">Uses your Claude subscription. Masna builds the agents’ image first if it is not there yet.</p>}
        </div>
      ) : s.url ? (
        <CodeForm url={s.url} checking={s.status === 'checking'} error={s.error} reload={reload} cancel={cancel} />
      ) : (
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          {work?.build?.status === 'running' ? (
            <>
              <p className="text-xs text-dim">The sign-in runs in the agents’ image, so Masna builds that first. It carries on by itself.</p>
              <div className="w-full">
                <BuildProgress build={work.build} />
              </div>
            </>
          ) : (
            <p role="status" className="flex items-center gap-2 text-sm">
              <Spinner />
              Getting your sign-in link…
            </p>
          )}
          {cancel}
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-dim hover:text-ink">Paste a token instead</summary>
        <div className="mt-2">
          <KeyForm
            name={CLAUDE_TOKEN}
            label="Claude token"
            hint={
              <>
                On a computer with Claude Code, run <code className="code">claude setup-token</code> and paste the token it prints. It is stored in your Masna folder and never shown again.
              </>
            }
            onSaved={onSaved}
          />
        </div>
      </details>
    </div>
  );
}

/** Turns the task pipeline on for a project, with the toolchain its agents and tests need. */
export function PipelineForm({ work, onSaved }: SetupWork & { onSaved?: () => Promise<void> | void }) {
  const id = useId();
  const [picked, setPicked] = useState('');
  const [chosen, setChosen] = useState('');
  const { busy, error, send } = useSend(onSaved);
  const project = work?.projects.find((p) => p.id === picked) ?? work?.projects[0];
  if (!work || !project) return null;
  const stack = chosen || (project.stack ?? 'node');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(`/api/projects/${encodeURIComponent(project.id)}/config`, { patch: { pipeline: true, ...(project.ownImage ? {} : { agent: { stack } }) } });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-end gap-2">
        {work.projects.length > 1 && (
          <label className="flex flex-col gap-1 text-xs text-dim">
            Project
            <select className={`${INPUT} text-ink`} value={project.id} onChange={(e) => { setPicked(e.target.value); setChosen(''); }}>
              {work.projects.map((p) => (
                <option key={p.id}>{p.id}</option>
              ))}
            </select>
          </label>
        )}
        {!project.ownImage && (
          <label className="flex flex-col gap-1 text-xs text-dim">
            Toolchain
            <select className={`${INPUT} text-ink`} value={stack} onChange={(e) => setChosen(e.target.value)} aria-describedby={`${id}-tools`}>
              {work.stacks.map((s) => (
                <option key={s.name}>{s.name}</option>
              ))}
            </select>
          </label>
        )}
        <button type="submit" disabled={busy} className={BTN}>
          {busy && <Spinner />}
          Turn on the pipeline for {project.id}
        </button>
      </div>
      {!project.ownImage && (
        <p id={`${id}-tools`} className="text-xs text-dim">
          What the agents and your tests run with: {work.stacks.find((s) => s.name === stack)?.tools}.
        </p>
      )}
      {error && <Problem>{error}</Problem>}
    </form>
  );
}

const POLICY_LOOK_MS = 30_000;

/**
 * Opens the pull request that tells Masna how to install and test a repo, then waits for a person to
 * merge it on GitHub. What it shows is read from GitHub each time. `terminal` is the other way to do it.
 */
export function PolicyForm({ project, onReady, terminal }: { project: string; onReady: () => Promise<void> | void; terminal: ReactNode }) {
  const { data, error, reload } = useApi<PolicyFileView>(`/api/setup/policy?project=${encodeURIComponent(project)}`, { project });
  const state = data?.state;
  // Merging happens on GitHub: look when the person comes back to this tab, and now and then.
  useEffect(() => {
    const look = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    document.addEventListener('visibilitychange', look);
    const t = state === 'waiting' ? setInterval(look, POLICY_LOOK_MS) : undefined;
    return () => {
      document.removeEventListener('visibilitychange', look);
      clearInterval(t);
    };
  }, [state, reload]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void (state === 'ready' && onReady()), [state]);

  if (!data) {
    if (error) return <PolicyBlocked error={error} retry={reload} />;
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-dim">
        <Spinner />
        Reading the repo on GitHub…
      </p>
    );
  }
  if (data.state === 'waiting' && data.pr) {
    return (
      <div className="flex min-w-0 flex-col items-start gap-2 rounded-md border border-line bg-bg px-3 py-3">
        <p role="status" className="text-sm font-medium">
          Waiting for you to merge pull request #{data.pr.number}
        </p>
        <p className="text-xs text-dim">Check the commands on GitHub and merge it there. Masna never merges this file itself. This step finishes on its own once it is merged.</p>
        <a href={data.pr.url} target="_blank" rel="noreferrer" className={BTN}>
          <GitPullRequest aria-hidden className="size-3.5" />
          Open #{data.pr.number} on GitHub
          <ExternalLink aria-hidden className="size-3.5" />
        </a>
      </div>
    );
  }
  if (data.state === 'blocked') return <PolicyBlocked error={data.error ?? 'Masna could not look at the repo.'} fileUrl={data.fileUrl} retry={reload} />;
  if (data.state === 'ready') return <p className="text-sm text-dim">The repo says how to test it now. Checking again…</p>;
  return (
    <>
      <PolicyFields key={project} project={project} file={data} onOpened={reload} />
      {/* It writes a whole new file, so not over one that is there. */}
      {!data.exists && terminal}
    </>
  );
}

function PolicyBlocked({ error, fileUrl, retry }: { error: string; fileUrl?: string | null; retry: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const again = async () => {
    setBusy(true);
    await retry();
    setBusy(false);
  };
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <Problem>{error}</Problem>
      <div className="flex flex-wrap gap-2">
        {fileUrl && (
          <a href={fileUrl} target="_blank" rel="noreferrer" className={BTN}>
            Open the file on GitHub
            <ExternalLink aria-hidden className="size-3.5" />
          </a>
        )}
        <button type="button" disabled={busy} onClick={() => void again()} className={BTN}>
          {busy && <Spinner />}
          Try again
        </button>
      </div>
    </div>
  );
}

function PolicyFields({ project, file, onOpened }: { project: string; file: PolicyFileView; onOpened: () => Promise<void> }) {
  const id = useId();
  // What was guessed when the form appeared: a later look must not replace what is being typed.
  const [install, setInstall] = useState(file.install);
  const [test, setTest] = useState(file.test);
  const { busy, error, send } = useSend(onOpened);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send('/api/setup/policy', { project, install, test });
  };
  const field = { autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, disabled: busy, className: `${INPUT} code w-full text-ink` } as const;
  return (
    <form onSubmit={submit} className="flex w-full min-w-0 max-w-xl flex-col gap-2.5">
      <p id={`${id}-intro`} className="text-xs break-words text-dim">
        {policyIntro(file)}
      </p>
      {file.pr && (
        <p className="text-sm">
          Pull request{' '}
          <a href={file.pr.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            #{file.pr.number}
          </a>{' '}
          was closed without merging. You can open a new one.
        </p>
      )}
      <label className="flex flex-col gap-1 text-xs text-dim">
        Install command (leave empty if there is nothing to install)
        <input {...field} value={install} onChange={(e) => setInstall(e.target.value)} placeholder="npm ci" aria-describedby={`${id}-intro`} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-dim">
        Test command
        <input {...field} value={test} onChange={(e) => setTest(e.target.value)} placeholder="npm test" aria-describedby={`${id}-intro`} />
      </label>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <button type="submit" disabled={busy || !test.trim()} className={BTN}>
          {busy ? <Spinner /> : <GitPullRequest aria-hidden className="size-3.5" />}
          {busy ? 'Opening…' : 'Open a pull request'}
        </button>
        <span className="text-xs text-dim">You check it and merge it on GitHub.</span>
      </div>
      {error && <Problem>{error}</Problem>}
    </form>
  );
}

/** Asks for the email plans are approved as, when neither git nor MASNA_USER says it. */
export function ApproverForm({ onSaved }: { onSaved?: () => Promise<void> | void }) {
  const id = useId();
  const [email, setEmail] = useState('');
  const { reload } = useSession();
  const { busy, error, send } = useSend(async () => {
    reload();
    await onSaved?.();
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void send('/api/setup/approver', { email });
      }}
      className="flex flex-col gap-1.5"
    >
      <label htmlFor={id} className="text-xs text-dim">
        Your email
      </label>
      <div className="flex max-w-md gap-2">
        <input id={id} type="email" autoComplete="email" className={`${INPUT} flex-1`} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        <button type="submit" disabled={busy || !email.trim()} className={BTN}>
          {busy && <Spinner />}
          Save
        </button>
      </div>
      {error && <Problem>{error}</Problem>}
    </form>
  );
}
