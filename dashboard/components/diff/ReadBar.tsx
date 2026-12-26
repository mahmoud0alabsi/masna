// The thin bar of "What to read": how a change's lines split into what to read (your colour),
// what tests written first cover (green) and what is mechanical (faint). Decoration only: the
// numbers are always said in words beside it.

import type { ReadGroup } from '@api/types.ts';

export const GROUP_INK: Record<ReadGroup, string> = { read: 'bg-you', covered: 'bg-ok opacity-75', mechanical: 'bg-line-2' };

export function ReadBar({ parts, className = '' }: { parts: { group: ReadGroup; lines: number }[]; className?: string }) {
  return (
    <span aria-hidden className={`flex h-[3px] gap-[3px] ${className}`}>
      {parts.map((p) => (
        <i key={p.group} className={`min-w-[3px] rounded-full ${GROUP_INK[p.group]}`} style={{ flex: p.lines }} />
      ))}
    </span>
  );
}

/** The small square that says which group a file or a legend entry is in. */
export function GroupSwatch({ group, className = '' }: { group: ReadGroup; className?: string }) {
  return <i aria-hidden className={`inline-block size-[9px] shrink-0 rounded-[2px] ${GROUP_INK[group]} ${className}`} />;
}
