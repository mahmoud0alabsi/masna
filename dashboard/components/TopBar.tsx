'use client';

// The bar above every page, straight on the page background with no fill or line of its own:
// the page's name, one sentence saying what the page is, what Masna is doing, and the search box.
// Theme and sign-out live in the menu on the person at the bottom of the sidebar; what waits for
// you is the Inbox's badge.

import { Menu, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ProjectSummary } from '@api/types.ts';
import { pageHead } from '../lib/crumbs';
import type { Route } from '../lib/route';
import { NO_TOP, topLayout, type WindowTop } from '../lib/windowTop';
import { PlanChip } from './PlanUsage';
import { BoardSync } from './BoardSync';
import { QueueIndicator } from './QueueIndicator';
import { openPalette } from './shellEvents';
import { useQueryParam } from './useQuery';
import { FoldButton, WindowArrows } from './WindowControls';

/** The palette's keys as this computer writes them. */
function useShortcut(): string {
  const [keys, setKeys] = useState('⌘K');
  useEffect(() => {
    if (!/Mac|iPhone|iPad/.test(navigator.platform)) setKeys('Ctrl K');
  }, []);
  return keys;
}

export const KBD = 'rounded-[4px] border border-line-2 px-[5px] font-mono text-[10.5px] leading-[17px] text-faint';

export function TopBar({
  route,
  projects,
  onMenu,
  top = NO_TOP,
  collapsed = false,
  onToggle,
  onPeek,
}: {
  route: Route | null;
  projects: ProjectSummary[] | null;
  onMenu(): void;
  /** The window's top in the desktop app; in a browser, nothing. */
  top?: WindowTop;
  collapsed?: boolean;
  onToggle?: () => void;
  onPeek?: (on: boolean) => void;
}) {
  const place = topLayout(top.top, collapsed);
  // Insights for every project can be filtered to one: then the sentence names it, as that project's own page does.
  const [pickedQ] = useQueryParam('project', '');
  const picked = route?.kind === 'insights' && !route.project ? projects?.find((p) => p.id === pickedQ)?.id : undefined;
  const head = pageHead(route, projects?.length ?? 0, picked);
  const keys = useShortcut();
  return (
    // On a phone the bar stays at the top while the page scrolls under it, so there it is filled
    // with the page's own colour. From tablet width up it is 43px of bar, 10px from the window's
    // top and 8px above the work panel, as drawn.
    // In the desktop app on a Mac the window is moved by the bar's empty parts, and the bar starts
    // right of the window's buttons wherever they are over it: on a phone-wide window, and beside the
    // folded sidebar, which is narrower than they are.
    <header
      className={`win-drag sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 bg-bg px-3 max-md:lights:pl-[78px] md:static md:h-[61px] md:bg-transparent md:pt-4 md:pr-4 md:pb-3 md:pl-1.5 md:lights:h-[52px] md:lights:pt-[9px] md:lights:pb-[10px] motion-safe:transition-[padding] motion-safe:duration-200 motion-safe:ease-out ${place.gap === 'header' ? 'md:lights:pl-[132px]' : ''}`}
    >
      <button type="button" onClick={onMenu} aria-label="Open menu" className="grid size-10 shrink-0 place-items-center rounded-md text-dim hover:bg-sunk hover:text-ink focus-visible:outline-2 focus-visible:outline-masna md:hidden">
        <Menu aria-hidden className="size-5" />
      </button>
      {/* In full screen on a Mac with the sidebar folded, its controls are here. With the window's buttons over the
          page the shell draws them, and this bar leaves them room. */}
      {place.controls === 'header' && top.top !== 'inset' && onToggle && (
        <div className="hidden shrink-0 items-center gap-2 md:flex">
          <FoldButton collapsed={collapsed} onToggle={onToggle} onPeek={onPeek} />
          <WindowArrows top={top} className="flex" />
        </div>
      )}
      {/* Each page has its own heading for screen readers; this is the same name for the eye. */}
      <p className="flex min-w-0 flex-1 items-center gap-3 pl-1 md:pl-0">
        <strong className="shrink-0 text-xl leading-[29px] font-medium tracking-[-0.03em] text-ink">{head?.title}</strong>
        {head?.sub && <span className="hidden min-w-0 truncate text-sm leading-[1.45] tracking-[-0.078px] text-faint sm:block">{head.sub}</span>}
      </p>
      <BoardSync projects={projects} project={(route && 'project' in route ? route.project : null) || null} />
      <PlanChip />
      <QueueIndicator projects={projects} />
      <button
        type="button"
        onClick={openPalette}
        aria-label="Search or run a command"
        className="flex h-10 min-w-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] bg-panel pr-2.5 pl-3 text-[13px] leading-[1.45] tracking-normal text-dim shadow-card hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-masna md:h-[33px]"
      >
        <Search aria-hidden strokeWidth={1.75} className="size-4" />
        <span className="hidden lg:inline">Search or run a command</span>
        <kbd className={`${KBD} hidden tracking-normal sm:inline-block lg:ml-3.5`}>{keys}</kbd>
      </button>
    </header>
  );
}
