'use client';

import { ExternalLink } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { CLAUDE_TOKEN } from '../../../lib/setup';
import { Button } from '../../ui/button';
import { BuildProgress } from './BuildImage';
import { KeyForm } from './KeyForm';
import { BOX, DockerLog, INPUT, Problem, Spinner, useSend } from './shared';
import type { SetupWork } from './useSetupWork';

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
    <form onSubmit={submit} className={`${BOX} gap-3 py-3`}>
      <div className="flex flex-col items-start gap-1.5">
        <span className="text-[13px]">1. Sign in to Claude in your browser. It gives you a code.</span>
        <Button asChild variant="outline">
          <a href={url} target="_blank" rel="noreferrer">
            Open the sign-in page
            <ExternalLink aria-hidden className="size-3.5" />
          </a>
        </Button>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-[13px]">
          2. Paste the code here.
        </label>
        <div className="flex max-w-md flex-wrap gap-2">
          <input id={id} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} disabled={waiting} className={`${INPUT} code flex-1 basis-48`} value={code} onChange={(e) => setCode(e.target.value)} aria-invalid={Boolean(refused || error)} />
          <Button type="submit" disabled={waiting || !code.trim()}>
            {waiting && <Spinner />}
            {waiting ? 'Checking…' : 'Finish sign-in'}
          </Button>
          {cancel}
        </div>
        {(refused || error) && <Problem>{refused ?? error}</Problem>}
      </div>
    </form>
  );
}

/** Signs the agents in to Claude, with pasting a token as the way that always works. */
export function ClaudeSignIn({ work, reload, onSaved, main = false }: SetupWork & { onSaved?: () => Promise<void> | void; /** The page's next action: drawn as the main button. */ main?: boolean }) {
  const start = useSend(reload);
  const stop = useSend(reload);
  const s = work?.signIn ?? null;
  const cancel = (
    <Button type="button" variant="ghost" disabled={stop.busy} onClick={() => void stop.send('/api/setup/claude/cancel')}>
      Cancel
    </Button>
  );
  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      {!s || s.status === 'failed' || s.status === 'done' ? (
        <div className="flex flex-col items-start gap-2">
          <Button type="button" variant={main ? 'default' : 'outline'} disabled={start.busy || !work} onClick={() => void start.send('/api/setup/claude/start')}>
            {start.busy && <Spinner />}
            Sign in to Claude
          </Button>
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
            <p role="status" className="flex items-center gap-2 text-[13px]">
              <Spinner />
              Getting your sign-in link…
            </p>
          )}
          {cancel}
        </div>
      )}
      <details>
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
