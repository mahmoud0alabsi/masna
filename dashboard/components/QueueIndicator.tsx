'use client';

// Header: how much the factory is doing right now, linking to the Queue page.

import Link from 'next/link';
import { useApi } from './useApi';

export function QueueIndicator({ active }: { active: boolean }) {
  const { data } = useApi<{ jobs: number; agents: number; waiting: number; failed: number }>('/api/queue/counts', { jobs: true });
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;
  const label = data ? `${n(data.jobs, 'job')} · ${n(data.agents, 'agent')} running · ${data.waiting} waiting${data.failed ? ` · ${data.failed} gave up` : ''}` : 'Queue';
  return (
    <Link
      href="/queue"
      title="Jobs: quick work like judging and merging PRs. Agents: containers building or reviewing tasks. Open the Queue page for details."
      className={`flex items-center gap-1.5 text-sm ${active ? 'text-ink' : 'text-dim hover:text-ink'}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${data?.failed ? 'bg-st-stuck' : data && data.jobs + data.agents ? 'bg-st-working' : 'bg-line'}`} aria-hidden />
      <span className="sr-only">Queue: </span>
      {label}
    </Link>
  );
}
