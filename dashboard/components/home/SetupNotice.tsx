'use client';

// The one line the Inbox says about setup: steps a task cannot run without (it stays until they
// are done), or optional ones (it can be closed, and stays closed until a new one appears).

import { ListChecks, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { GET_STARTED } from '../../lib/route';
import { setupNotice } from '../../lib/setup';
import { useSetupReport } from './setup/useSetupReport';

const DISMISSED_KEY = 'masna.setupNotice.dismissed';

export function SetupNotice() {
  const { report } = useSetupReport();
  // Undefined until storage is read, so a closed line does not flash on the way in.
  const [dismissed, setDismissed] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    try {
      setDismissed(localStorage.getItem(DISMISSED_KEY));
    } catch {
      setDismissed(null);
    }
  }, []);
  if (dismissed === undefined) return null;
  const notice = setupNotice(report, dismissed);
  if (!notice) return null;
  const close = () => {
    setDismissed(notice.sig);
    try {
      localStorage.setItem(DISMISSED_KEY, notice.sig);
    } catch {
      /* storage blocked: closed for this visit */
    }
  };
  return (
    <p className="flex items-start gap-2 px-2.5 pt-2 text-xs text-dim">
      <ListChecks aria-hidden className={`mt-px size-[15px] shrink-0 ${notice.kind === 'required' ? 'text-you' : 'text-faint'}`} strokeWidth={1.75} />
      <Link href={GET_STARTED} className="sf-tap min-w-0 underline decoration-line-2 underline-offset-2 hover:text-ink">
        {notice.text}
      </Link>
      {notice.kind === 'optional' && (
        <button type="button" onClick={close} aria-label="Dismiss" className="sf-tap -my-0.5 ml-auto grid size-5 shrink-0 place-items-center rounded-sm text-faint hover:bg-sunk hover:text-ink">
          <X aria-hidden className="size-3.5" />
        </button>
      )}
    </p>
  );
}
