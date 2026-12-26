'use client';

// The one line the Inbox says about setup: steps a task cannot run without. It stays until they
// are done. Optional steps are not said here: the sidebar's Get started item covers them.

import { ListChecks } from 'lucide-react';
import Link from 'next/link';
import { GET_STARTED } from '../../lib/route';
import { setupNotice } from '../../lib/setup';
import { useSetupReport } from './setup/useSetupReport';

export function SetupNotice() {
  const { report } = useSetupReport();
  const notice = setupNotice(report);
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
