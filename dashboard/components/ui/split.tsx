'use client';

// Two columns side by side where the pane is wide enough, one under the other where it is not. The
// line between them is dragged (or moved with the arrow keys) and each place remembers its share.

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { clampShare, SPLIT_STEP } from '../../lib/split';
import { readStored, store } from '../../lib/stored';

/** `plan` opens sooner and keeps its side in view; `half` waits for room for two columns of cards. */
const LOOK = {
  plan: {
    grid: '@[760px]/split:grid-cols-[minmax(0,1fr)_var(--side)]',
    side: 'border-t border-line pt-5 @[760px]/split:sticky @[760px]/split:top-5 @[760px]/split:max-h-[calc(100dvh-9.5rem)] @[760px]/split:self-start @[760px]/split:border-t-0 @[760px]/split:pt-0 @[760px]/split:pl-7 @[760px]/split:shadow-[inset_1px_0_0_var(--line)]',
    handle: '@[760px]/split:block',
  },
  half: {
    grid: '@[1000px]/split:grid-cols-[minmax(0,1fr)_var(--side)]',
    side: 'relative @[1000px]/split:pl-7 @[1000px]/split:shadow-[inset_1px_0_0_var(--line)]',
    handle: '@[1000px]/split:block',
  },
};

export function Split({ id, look, initial, label, side, children }: { id: string; look: keyof typeof LOOK; /** The side column's share of the width, in percent. */ initial: number; label: string; side: ReactNode; children: ReactNode }) {
  const [share, setShare] = useState(initial);
  const grid = useRef<HTMLDivElement>(null);
  const key = `sf:split:${id}`;
  useEffect(() => {
    const saved = Number(readStored(key));
    if (saved) setShare(clampShare(saved));
  }, [key]);
  const keep = (v: number) => {
    setShare(v);
    store(key, String(v));
  };
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const box = grid.current!.getBoundingClientRect();
    const el = e.currentTarget;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    let v = share;
    el.onpointermove = (m) => setShare((v = clampShare(((box.right - m.clientX) / box.width) * 100)));
    el.onpointerup = () => {
      el.onpointermove = null;
      el.onpointerup = null;
      store(key, String(v));
    };
  };
  const nudge = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowLeft' ? SPLIT_STEP : e.key === 'ArrowRight' ? -SPLIT_STEP : 0;
    if (!by) return;
    e.preventDefault();
    keep(clampShare(share + by));
  };
  const l = LOOK[look];
  return (
    <div className="@container/split">
      <div ref={grid} style={{ '--side': `${share}%` } as CSSProperties} className={`grid grid-cols-[minmax(0,1fr)] gap-x-7 gap-y-7 [&>*]:min-w-0 ${l.grid}`}>
        <div>{children}</div>
        <div className={`flex min-h-0 flex-col ${l.side}`}>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={label}
            aria-valuenow={Math.round(share)}
            tabIndex={0}
            onPointerDown={drag}
            onKeyDown={nudge}
            className={`absolute inset-y-0 -left-1 z-[2] hidden w-2 cursor-col-resize touch-none hover:bg-masna/30 focus-visible:bg-masna/40 ${l.handle}`}
          />
          {side}
        </div>
      </div>
    </div>
  );
}
