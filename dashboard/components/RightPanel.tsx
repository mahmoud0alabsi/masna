'use client';

// The right-hand panel on wide screens: drag its left edge to resize it, or collapse it to a
// thin strip. Both are remembered per browser. On narrower screens it is an ordinary block.

import { PanelRightClose, PanelRightOpen, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { clampWidth, readPanel, type PanelState } from '../lib/panelWidth';

const WIDE = '(min-width: 1280px)';

function useWide(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(WIDE);
    const on = () => setWide(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

export function RightPanel({
  id,
  label,
  defaultWidth,
  className = '',
  expand,
  onClose,
  fold = true,
  children,
}: {
  /** False for a panel that has its own way to be put away: it has no "hide" button and never folds to a strip. */
  fold?: boolean;
  /** Given, the panel has a close button instead of folding to a strip: what it shows was asked for, and can be put away. */
  onClose?: () => void;
  /** Changing this to a new truthy value opens the panel if it is collapsed. */
  expand?: number;
  /** Names the saved width, so each page keeps its own. */
  id: string;
  label: string;
  defaultWidth: number;
  /** Classes for the panel itself, on every screen size. */
  className?: string;
  children: ReactNode;
}) {
  const key = `sf.panel.${id}`;
  const wide = useWide();
  const [state, setState] = useState<PanelState>({ width: defaultWidth, collapsed: false });
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; w: number } | null>(null);

  useEffect(() => {
    try {
      setState(readPanel(localStorage.getItem(key), defaultWidth));
    } catch {
      /* storage blocked: defaults */
    }
  }, [key, defaultWidth]);

  const save = useCallback(
    (next: PanelState) => {
      setState(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* storage blocked: this page only */
      }
    },
    [key],
  );

  useEffect(() => {
    if (!expand) return;
    setState((s) => {
      if (!s.collapsed) return s;
      const next = { ...s, collapsed: false };
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* storage blocked */
      }
      return next;
    });
  }, [expand, key]);

  const width = clampWidth(state.width, typeof window === 'undefined' ? 1600 : window.innerWidth);
  const setWidth = (w: number) => save({ width: clampWidth(w, window.innerWidth), collapsed: false });

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, w: width };
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    // The panel sits on the right, so dragging left makes it wider.
    setState((s) => ({ ...s, width: clampWidth(start.current!.w + (start.current!.x - e.clientX), window.innerWidth) }));
  };
  const onPointerUp = () => {
    if (!start.current) return;
    start.current = null;
    setDragging(false);
    setState((s) => {
      try {
        localStorage.setItem(key, JSON.stringify(s));
      } catch {
        /* storage blocked */
      }
      return s;
    });
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    if (e.key === 'ArrowLeft') setWidth(width + step);
    else if (e.key === 'ArrowRight') setWidth(width - step);
    else if (e.key === 'Home') setWidth(defaultWidth);
    else return;
    e.preventDefault();
  };

  const close = onClose && (
    <button
      type="button"
      onClick={onClose}
      className="absolute top-3 right-3 z-10 grid size-8 place-items-center rounded-md text-dim hover:bg-sunk hover:text-ink focus-visible:outline-2 focus-visible:outline-masna"
      aria-label={`Close ${label.toLowerCase()}`}
      title={`Close ${label.toLowerCase()}`}
    >
      <X className="size-4" />
    </button>
  );

  if (!wide) {
    return (
      <aside aria-label={label} className={`${onClose ? 'relative ' : ''}${className}`}>
        {close}
        {children}
      </aside>
    );
  }

  if (state.collapsed && !onClose && fold) {
    return (
      <aside aria-label={label} className="flex w-11 shrink-0 flex-col items-center gap-3 border-l border-line bg-panel py-3">
        <button
          type="button"
          onClick={() => save({ ...state, collapsed: false })}
          className="grid size-8 place-items-center rounded-md text-dim hover:bg-sunk hover:text-ink"
          aria-label={`Show ${label.toLowerCase()}`}
          title={`Show ${label.toLowerCase()}`}
        >
          <PanelRightOpen className="size-4" />
        </button>
        <span className="text-xs text-dim [writing-mode:vertical-rl]">{label}</span>
      </aside>
    );
  }

  return (
    <aside aria-label={label} style={{ width }} className={`relative shrink-0 ${className}`}>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${label.toLowerCase()}`}
        aria-valuenow={width}
        tabIndex={0}
        title="Drag to resize. Double-click to reset."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => setWidth(defaultWidth)}
        onKeyDown={onKeyDown}
        className={`group absolute inset-y-0 -left-1.5 z-20 w-3 cursor-col-resize touch-none focus-visible:outline-none`}
      >
        <span
          aria-hidden
          className={`absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 transition-colors group-hover:bg-masna group-focus-visible:bg-masna ${dragging ? 'bg-masna' : 'bg-transparent'}`}
        />
      </div>
      {close ??
        (fold && (
        <button
          type="button"
          onClick={() => save({ ...state, collapsed: true })}
          className="absolute right-3 top-3 z-10 grid size-8 place-items-center rounded-md text-dim hover:bg-sunk hover:text-ink"
          aria-label={`Hide ${label.toLowerCase()}`}
          title={`Hide ${label.toLowerCase()}`}
        >
          <PanelRightClose className="size-4" />
        </button>
        ))}
      {children}
    </aside>
  );
}
