'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { SessionView } from '@api/types.ts';
import { loginStart, safeNext } from '../../lib/route';
import { MasnaLogo } from '../MasnaMark';

/** Sign-in. With a password, a form that posts to the engine; without one, how to get the sign-in link. */
export function Login() {
  const [state, setState] = useState<'checking' | 'form' | 'open' | 'link'>('checking');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Not getJson: a 401 here is the normal case, not a reason to redirect.
    fetch('/api/session', { credentials: 'same-origin' })
      .then(async (r) => {
        const body: unknown = await r.json().catch(() => null);
        const start = loginStart(r.ok, r.ok ? (body as SessionView) : null, (body as { signIn?: string } | null)?.signIn);
        if (start === 'signedIn') location.replace(safeNext(new URLSearchParams(location.search).get('next')));
        else setState(start);
      })
      .catch(() => setState('form'));
  }, []);
  useEffect(() => {
    if (state === 'form') field.current?.focus();
  }, [state]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await fetch('/api/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: field.current?.value ?? '' }),
      });
      if (r.ok) {
        // A full load, so the live stream and session start fresh.
        location.href = safeNext(new URLSearchParams(location.search).get('next'));
        return;
      }
      setError(r.status === 401 ? 'Wrong password.' : `Could not sign in (HTTP ${r.status}).`);
    } catch (err) {
      setError(`Could not reach Masna: ${(err as Error).message}`);
    }
    setBusy(false);
    if (field.current) {
      field.current.value = '';
      field.current.focus();
    }
  };

  return (
    <div className="flex flex-col gap-5 rounded-xl border border-line bg-panel p-6">
      <h1>
        <MasnaLogo className="h-7 w-auto" />
      </h1>
      {state === 'checking' && <p className="text-sm text-dim">Checking…</p>}
      {state === 'open' && (
        <p className="text-sm">
          This Masna has no password; you are already in.{' '}
          <Link href="/" className="underline underline-offset-2">
            Go home
          </Link>
        </p>
      )}
      {state === 'link' && (
        <div className="flex flex-col gap-2 text-sm">
          <p>Sign in with a link from the computer Masna runs on. In a terminal there:</p>
          <code className="rounded-md border border-line bg-sunk px-3 py-2">masna open</code>
          <p className="text-dim">
            With Docker: <code>docker exec masna masna open</code>. The desktop app signs in by itself.
          </p>
        </div>
      )}
      {state === 'form' && (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <label htmlFor="pw" className="text-sm">
            Password
          </label>
          <input
            id="pw"
            ref={field}
            type="password"
            autoComplete="current-password"
            required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'pw-error' : undefined}
            className="rounded-md border border-line bg-sunk px-3 py-2 text-sm"
          />
          {error && (
            <p id="pw-error" role="alert" className="text-sm text-bad">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy} className="rounded-md bg-main px-3 py-2 text-sm font-medium text-on-main disabled:opacity-60">
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      )}
    </div>
  );
}
