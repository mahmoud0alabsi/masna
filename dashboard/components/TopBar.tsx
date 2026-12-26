'use client';

// The bar above every page, straight on the page background with no fill or line of its own:
// the page's name, one sentence saying what the page is, and the search box. Theme and sign-out
// live in the menu on the person at the bottom of the sidebar; what waits for you is the Inbox's badge.

import { Menu, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ProjectSummary } from '@api/types.ts';
import { pageHead } from '../lib/crumbs';
import type { Route } from '../lib/route';
import { openPalette } from './shellEvents';

/** The palette's keys as this computer writes them. */
function useShortcut(): string {
  const [keys, setKeys] = useState('⌘K');
  useEffect(() => {
    if (!/Mac|iPhone|iPad/.test(navigator.platform)) setKeys('Ctrl K');
  }, []);
  return keys;
}

export const KBD = 'rounded-[4px] border border-line-2 px-[5px] font-mono text-[10.5px] leading-[17px] text-faint';

export function TopBar({ route, projects, onMenu }: { route: Route | null; projects: ProjectSummary[] | null; onMenu(): void }) {
  const head = pageHead(route, projects?.length ?? 0);
  const keys = useShortcut();
  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 bg-sunk px-3 md:static md:h-[62px] md:pt-4 md:pr-2.5 md:pb-3 md:pl-1.5">
      <button type="button" onClick={onMenu} aria-label="Open menu" className="grid size-9 shrink-0 place-items-center rounded-md text-dim hover:bg-sunk hover:text-ink focus-visible:outline-2 focus-visible:outline-masna md:hidden">
        <Menu aria-hidden className="size-5" />
      </button>
      {/* Each page has its own heading for screen readers; this is the same name for the eye. */}
      <p className="flex min-w-0 flex-1 items-baseline gap-3">
        <strong className="shrink-0 font-display text-xl leading-none font-medium tracking-[-0.03em] text-ink">{head?.title}</strong>
        {head?.sub && <span className="hidden min-w-0 truncate text-sm text-faint sm:block">{head.sub}</span>}
      </p>
      <button
        type="button"
        onClick={openPalette}
        aria-label="Search or run a command"
        className="flex h-[34px] shrink-0 items-center gap-2 whitespace-nowrap rounded-[10px] bg-panel pr-2.5 pl-3 text-[13px] text-dim shadow-card hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-masna"
      >
        <Search aria-hidden className="size-[15px]" />
        <span className="hidden lg:inline">Search or run a command</span>
        <kbd className={`${KBD} hidden sm:inline-block lg:ml-3.5`}>{keys}</kbd>
      </button>
    </header>
  );
}
