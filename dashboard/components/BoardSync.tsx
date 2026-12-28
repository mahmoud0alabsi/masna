'use client';

// Sync now, for projects that take tasks from a GitHub board. Coming back to the app syncs too.

import { RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ProjectSummary } from '@api/types.ts';
import { postAction } from '../lib/api';
import { boardsIn, dueOnReturn, syncLabel } from '../lib/boardSync';
import { useSession } from './LiveProvider';

/** How long the button says what came of a sync. */
const SHOWN_MS = 4_000;

export function BoardSync({ projects, project }: { projects: ProjectSummary[] | null; project: string | null }) {
  const { session } = useSession();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; note?: string; error?: string } | null>(null);
  const last = useRef(0);
  const shown = boardsIn(projects, project).length > 0;
  const anyBoard = boardsIn(projects, null).length > 0;
  const csrf = session?.csrf;

  useEffect(() => {
    if (!anyBoard || !csrf) return;
    const back = () => {
      const now = Date.now();
      if (!dueOnReturn({ visible: document.visibilityState === 'visible', last: last.current, now })) return;
      last.current = now;
      // A failure here is logged by Masna; only a person who asked is told on screen.
      void postAction('/api/sync', {}, csrf);
    };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [anyBoard, csrf]);

  useEffect(() => {
    if (!result) return;
    const t = setTimeout(() => setResult(null), SHOWN_MS);
    return () => clearTimeout(t);
  }, [result]);

  if (!shown || !csrf) return null;
  const sync = async () => {
    if (busy) return;
    setBusy(true);
    setResult(null);
    last.current = Date.now();
    setResult(await postAction('/api/sync', project ? { project } : {}, csrf));
    setBusy(false);
  };
  const label = syncLabel({ busy, result });
  return (
    <button
      type="button"
      onClick={() => void sync()}
      aria-label={`${label} (GitHub board)`}
      title={result && !result.ok ? result.error : 'Check the GitHub board for new and moved cards'}
      className="flex h-10 min-w-10 shrink-0 items-center justify-center gap-2 rounded-[10px] bg-panel px-3 text-[13px] whitespace-nowrap text-dim shadow-card hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-masna md:h-[33px]"
    >
      <RefreshCw aria-hidden strokeWidth={1.75} className={`size-4 ${busy ? 'motion-safe:animate-spin' : ''} ${result && !result.ok ? 'text-bad' : ''}`} />
      <span role="status" className="hidden lg:inline">{label}</span>
    </button>
  );
}
