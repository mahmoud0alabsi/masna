'use client';

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '../../ui/button';
import { INPUT, LABEL, Problem, Spinner, useSend } from './shared';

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
      <label htmlFor={id} className={LABEL}>
        {label ?? (
          <>
            Paste <span className="code text-ink">{name}</span>
          </>
        )}
      </label>
      <div className="flex max-w-md gap-2">
        <input id={id} type="password" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" className={`${INPUT} flex-1`} value={value} onChange={(e) => setValue(e.target.value)} aria-invalid={Boolean(error)} aria-describedby={`${id}-hint`} />
        <Button type="submit" variant="outline" disabled={busy || !value.trim()}>
          {busy && <Spinner />}
          Save
        </Button>
      </div>
      <p id={`${id}-hint`} className="text-xs text-dim">
        {hint ?? 'It is stored in your Masna folder on this computer and never shown again.'}
      </p>
      {error && <Problem>{error}</Problem>}
    </form>
  );
}
