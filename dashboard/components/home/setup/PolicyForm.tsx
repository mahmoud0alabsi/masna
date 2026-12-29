'use client';

import { ExternalLink, GitPullRequest } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import type { PolicyFileView } from '@api/types.ts';
import { policyIntro } from '../../../lib/setup';
import { Button } from '../../ui/button';
import { useApi } from '../../useApi';
import { BOX, INPUT, LABEL, Problem, Spinner, useSend } from './shared';

const POLICY_LOOK_MS = 30_000;

/**
 * Opens the pull request that tells Masna how to install and test a repo, then waits for a person to
 * merge it on GitHub. What it shows is read from GitHub each time. `terminal` is the other way to do it.
 */
export function PolicyForm({ project, onReady, terminal }: { project: string; onReady: () => Promise<void> | void; terminal: ReactNode }) {
  const { data, error, reload } = useApi<PolicyFileView>(`/api/setup/policy?project=${encodeURIComponent(project)}`, { project }, { keep: false });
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
      <p role="status" className="flex items-center gap-2 text-[13px] text-dim">
        <Spinner />
        Reading the repo on GitHub…
      </p>
    );
  }
  if (data.state === 'waiting' && data.pr) {
    return (
      <div className={`${BOX} items-start py-3`}>
        <p role="status" className="text-[13px] font-medium">
          Waiting for you to merge pull request #{data.pr.number}
        </p>
        <p className="text-xs text-dim">Check the commands on GitHub and merge it there. Masna never merges this file itself. This step finishes on its own once it is merged.</p>
        <Button asChild variant="outline">
          <a href={data.pr.url} target="_blank" rel="noreferrer">
            <GitPullRequest aria-hidden className="size-3.5" />
            Open #{data.pr.number} on GitHub
            <ExternalLink aria-hidden className="size-3.5" />
          </a>
        </Button>
      </div>
    );
  }
  if (data.state === 'blocked') return <PolicyBlocked error={data.error ?? 'Masna could not look at the repo.'} fileUrl={data.fileUrl} retry={reload} />;
  if (data.state === 'ready') return <p className="text-[13px] text-dim">The repo says how to test it now. Checking again…</p>;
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
          <Button asChild variant="outline">
            <a href={fileUrl} target="_blank" rel="noreferrer">
              Open the file on GitHub
              <ExternalLink aria-hidden className="size-3.5" />
            </a>
          </Button>
        )}
        <Button type="button" variant="outline" disabled={busy} onClick={() => void again()}>
          {busy && <Spinner />}
          Try again
        </Button>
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
  const field = { autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, disabled: busy, className: `${INPUT} code w-full` } as const;
  return (
    <form onSubmit={submit} className="flex w-full max-w-xl min-w-0 flex-col gap-2.5">
      <p id={`${id}-intro`} className="text-xs break-words text-dim">
        {policyIntro(file)}
      </p>
      {file.pr && (
        <p className="text-[13px]">
          Pull request{' '}
          <a href={file.pr.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            #{file.pr.number}
          </a>{' '}
          was closed without merging. You can open a new one.
        </p>
      )}
      <label className={`flex flex-col gap-1 ${LABEL}`}>
        Install command (leave empty if there is nothing to install)
        <input {...field} value={install} onChange={(e) => setInstall(e.target.value)} placeholder="npm ci" aria-describedby={`${id}-intro`} />
      </label>
      <label className={`flex flex-col gap-1 ${LABEL}`}>
        Test command
        <input {...field} value={test} onChange={(e) => setTest(e.target.value)} placeholder="npm test" aria-describedby={`${id}-intro`} />
      </label>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Button type="submit" variant="outline" disabled={busy || !test.trim()}>
          {busy ? <Spinner /> : <GitPullRequest aria-hidden className="size-3.5" />}
          {busy ? 'Opening…' : 'Open a pull request'}
        </Button>
        <span className="text-xs text-dim">You check it and merge it on GitHub.</span>
      </div>
      {error && <Problem>{error}</Problem>}
    </form>
  );
}
