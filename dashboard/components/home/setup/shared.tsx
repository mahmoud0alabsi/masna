'use client';

// What the setup buttons and forms share: one request at a time with its error beside the button,
// the field look, and the small pieces every form shows.

import { Loader2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { postAction } from '../../../lib/api';
import { useSession } from '../../LiveProvider';

export const INPUT = 'h-[30px] min-w-0 rounded-md bg-panel px-2.5 text-[13px] text-ink ring-1 ring-line-2 ring-inset placeholder:text-faint disabled:opacity-50';
export const LABEL = 'text-xs text-dim';
/** A block that sets a running or waiting piece of work apart from the text around it. */
export const BOX = 'flex min-w-0 flex-col gap-2 rounded-lg bg-sunk px-3 py-2.5 ring-1 ring-line ring-inset';

/** One request at a time, with its error kept next to the button that sent it. */
export function useSend(after?: () => Promise<void> | void) {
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

export function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-[13px] break-words text-bad">
      {children}
    </p>
  );
}

export function Spinner() {
  return <Loader2 aria-hidden className="size-3.5 shrink-0 motion-safe:animate-spin" />;
}

export function DockerLog({ text }: { text: string }) {
  return (
    <details className="w-full min-w-0 text-xs">
      <summary className="cursor-pointer text-dim hover:text-ink">What Docker said</summary>
      <pre className="code mt-1.5 max-h-56 overflow-auto rounded-md bg-sunk p-2.5 break-words whitespace-pre-wrap ring-1 ring-line ring-inset" tabIndex={0}>
        {text}
      </pre>
    </details>
  );
}
