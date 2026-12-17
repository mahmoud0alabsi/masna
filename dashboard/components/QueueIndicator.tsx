'use client';

// Header: how much the factory is doing right now, linking to the Queue page.

import Link from 'next/link';
import { useApi } from './useApi';

export function QueueIndicator({ active }: { active: boolean }) {
  const { data } = useApi<{ running: number; waiting: number; failed: number }>('/api/queue/counts', { jobs: true });
  const label = data ? `${data.running} running · ${data.waiting} waiting${data.failed ? ` · ${data.failed} gave up` : ''}` : 'Queue';
  return (
    <Link
      href="/queue"
      title="The factory's queue and workers"
      className={`flex items-center gap-1.5 text-sm ${active ? 'text-ink' : 'text-dim hover:text-ink'}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${data?.failed ? 'bg-st-stuck' : data?.running ? 'bg-st-working' : 'bg-line'}`} aria-hidden />
      <span className="sr-only">Queue: </span>
      {label}
    </Link>
  );
}
