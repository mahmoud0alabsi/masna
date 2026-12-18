'use client';

// Header: how much the factory is doing right now, linking to the Queue page.

import Link from 'next/link';
import { useApi } from './useApi';

export function QueueIndicator({ active }: { active: boolean }) {
  const { data } = useApi<{ jobs: number; agents: number; waiting: number; failed: number }>('/api/queue/counts', { jobs: true });
  const running = data ? data.jobs + data.agents : 0;
  // One short word in the bar; the tooltip and the Queue page have the detail.
  const label = !data ? 'Queue' : data.failed ? `${data.failed} gave up` : running ? `${running} running` : data.waiting ? `${data.waiting} waiting` : 'Idle';
  const detail = data ? `${data.jobs} job${data.jobs === 1 ? '' : 's'} and ${data.agents} agent${data.agents === 1 ? '' : 's'} running, ${data.waiting} waiting${data.failed ? `, ${data.failed} gave up` : ''}. Open the Queue page.` : 'Open the Queue page.';
  return (
    <Link
      href="/queue"
      title={detail}
      aria-label={`Queue: ${detail}`}
      className={`flex h-8 items-center gap-2 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium ${active ? 'border-ink/30 bg-raise text-ink' : 'border-line bg-panel text-dim hover:bg-raise hover:text-ink'}`}
    >
      {running > 0 ? (
        <span aria-hidden className="flex h-3 items-end gap-0.5">
          {[0, 1, 2].map((i) => (
            <span key={i} className="w-[3px] rounded-[1px] bg-st-working motion-safe:animate-pulse" style={{ height: `${[5, 11, 8][i]}px`, animationDelay: `${i * 180}ms` }} />
          ))}
        </span>
      ) : (
        <span aria-hidden className={`size-1.5 rounded-full ${data?.failed ? 'bg-st-stuck' : data?.waiting ? 'bg-st-needs' : 'bg-st-idle'}`} />
      )}
      <span className={data?.failed ? 'text-st-stuck' : undefined}>{label}</span>
    </Link>
  );
}
