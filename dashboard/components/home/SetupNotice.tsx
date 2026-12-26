'use client';

// The one line the Inbox says about setup: steps a task cannot run without. It stays until they
// are done. Optional steps are not said here: the sidebar's Get started item covers them.

import { ListChecks } from 'lucide-react';
import Link from 'next/link';
import { GET_STARTED } from '../../lib/route';
import { setupNotice } from '../../lib/setup';
import { useSetupLeft } from './setup/useSetupLeft';

export function SetupNotice() {
  // What the last look found, until this one answers: the line is there with the list, not after it.
  const { left } = useSetupLeft();
  const notice = setupNotice(left);
  if (!notice) return null;
  return (
    <p className="flex items-start gap-2 px-2.5 pt-2 text-xs text-dim">
      <ListChecks aria-hidden className="mt-px size-[15px] shrink-0 text-you" strokeWidth={1.75} />
      <Link href={GET_STARTED} className="sf-tap min-w-0 underline decoration-line-2 underline-offset-2 hover:text-ink">
        {notice.text}
      </Link>
    </p>
  );
}
