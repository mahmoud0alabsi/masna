'use client';

import { useId, useState } from 'react';
import { useSession } from '../../LiveProvider';
import { Button } from '../../ui/button';
import { INPUT, LABEL, Problem, Spinner, useSend } from './shared';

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
      <label htmlFor={id} className={LABEL}>
        Your email
      </label>
      <div className="flex max-w-md gap-2">
        <input id={id} type="email" autoComplete="email" className={`${INPUT} flex-1`} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        <Button type="submit" variant="outline" disabled={busy || !email.trim()}>
          {busy && <Spinner />}
          Save
        </Button>
      </div>
      {error && <Problem>{error}</Problem>}
    </form>
  );
}
