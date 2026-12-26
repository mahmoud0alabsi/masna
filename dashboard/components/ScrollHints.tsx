'use client';

// For a row that scrolls sideways inside its own box: a fade and a small arrow on each edge that
// hides more, so it is plain there is more to see, and a way to keep one part of the row in view.

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useState, type RefObject } from 'react';
import { scrollEdges, scrollToShow, type Edges } from '../lib/scrollEdges';

/** Room kept beside a part brought into view, so the hint does not sit on it. */
const HINT = 28;

/** Which edges of the row hide more, kept up to date as it scrolls and as its size changes. */
export function useScrollEdges(row: RefObject<HTMLElement | null>): Edges {
  const [edges, setEdges] = useState<Edges>({ left: false, right: false });
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const read = () => {
      const next = scrollEdges(el.scrollLeft, el.clientWidth, el.scrollWidth);
      setEdges((old) => (old.left === next.left && old.right === next.right ? old : next));
    };
    read();
    el.addEventListener('scroll', read, { passive: true });
    const ro = new ResizeObserver(read);
    ro.observe(el);
    for (const child of el.children) ro.observe(child);
    return () => {
      el.removeEventListener('scroll', read);
      ro.disconnect();
    };
  }, [row]);
  return edges;
}

/** Scrolls the row, and only the row, so the part matching `selector` shows; again whenever `when` changes. */
export function useKeepInView(row: RefObject<HTMLElement | null>, selector: string, when: unknown): void {
  useEffect(() => {
    const el = row.current;
    const part = el?.querySelector<HTMLElement>(selector);
    if (!el || !part || el.scrollWidth <= el.clientWidth + 1) return;
    const from = el.getBoundingClientRect().left;
    const at = part.getBoundingClientRect();
    const start = at.left - from + el.scrollLeft;
    el.scrollLeft = scrollToShow(el.scrollLeft, el.clientWidth, el.scrollWidth, start, start + at.width, HINT);
  }, [row, selector, when]);
}

/** The hints themselves, laid over the row's box: put them beside the row in a `relative` parent. */
export function ScrollHints({ edges, className = '' }: { edges: Edges; /** Where the hints stand, when not the whole height of the box. */ className?: string }) {
  const side = `pointer-events-none absolute z-10 flex w-7 items-center text-dim ${className || 'inset-y-0'}`;
  return (
    <>
      {edges.left && (
        <span aria-hidden className={`${side} left-0 justify-start bg-gradient-to-r from-panel via-panel/80 to-transparent`}>
          <ChevronLeft className="size-3.5" />
        </span>
      )}
      {edges.right && (
        <span aria-hidden className={`${side} right-0 justify-end bg-gradient-to-l from-panel via-panel/80 to-transparent`}>
          <ChevronRight className="size-3.5" />
        </span>
      )}
    </>
  );
}
