'use client';

// In the desktop app on a Mac the window has no title bar, so the page has Back and Forward itself,
// beside the room it leaves for the window's buttons. They move in the window's own history, which
// holds every page the dashboard opened. In a browser they are never shown: it has its own.

import { ChevronLeft, ChevronRight, PanelLeft } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NO_TOP, readWindowTop, TOP_ATTR, topMode, windowCalls, type WindowTop } from '../lib/windowTop';

/** What the app says about its window, kept up to date; in a browser, nothing. Known once the page runs: the styles do not wait for it. */
export function useWindowTop(): WindowTop {
  const [top, setTop] = useState<WindowTop>(NO_TOP);
  useEffect(() => {
    const app = windowCalls(window);
    if (!app) return;
    setTop((t) => ({ ...t, top: topMode(document.documentElement.getAttribute(TOP_ATTR)) }));
    const take = (v: unknown) => {
      const now = readWindowTop(v);
      if (now) setTop(now);
    };
    let on = true;
    void app.windowTop().then((v) => {
      if (on) take(v);
    });
    const stop = app.onWindowTop(take);
    return () => {
      on = false;
      stop();
    };
  }, []);
  return top;
}

const TOP_BUTTON =
  'grid size-[26px] shrink-0 place-items-center rounded-[7px] text-faint hover:bg-sunk hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-masna disabled:pointer-events-none disabled:opacity-40';

export function WindowArrows({ top, className = '' }: { top: WindowTop; className?: string }) {
  return (
    <div role="group" aria-label="History" className={`items-center gap-0.5 ${className}`}>
      <button type="button" disabled={!top.back} onClick={() => windowCalls(window)?.goBack()} aria-label="Back" title="Back" className={TOP_BUTTON}>
        <ChevronLeft aria-hidden className="size-4" />
      </button>
      <button type="button" disabled={!top.forward} onClick={() => windowCalls(window)?.goForward()} aria-label="Forward" title="Forward" className={TOP_BUTTON}>
        <ChevronRight aria-hidden className="size-4" />
      </button>
    </div>
  );
}

/** The second shortcut as this computer writes it; `[` works everywhere. */
function useFoldKeys(): string {
  const [keys, setKeys] = useState('Ctrl+B');
  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform)) setKeys('⌘B');
  }, []);
  return keys;
}

/** Folds the sidebar to its strip of icons, or opens it again. */
export function FoldButton({ collapsed, onToggle, onPeek }: { collapsed: boolean; onToggle: () => void; /** The pointer came to the button or left it: a folded sidebar shows itself meanwhile. */ onPeek?: (on: boolean) => void }) {
  const keys = useFoldKeys();
  const what = collapsed ? 'Open sidebar' : 'Collapse sidebar';
  return (
    <button
      type="button"
      onClick={() => {
        onPeek?.(false);
        onToggle();
      }}
      onPointerEnter={(e) => collapsed && e.pointerType === 'mouse' && onPeek?.(true)}
      onPointerLeave={() => onPeek?.(false)}
      aria-expanded={!collapsed}
      aria-label={what}
      title={collapsed ? undefined : `${what} ([ or ${keys})`}
      className={TOP_BUTTON}
    >
      <PanelLeft aria-hidden className="size-4" />
    </button>
  );
}
