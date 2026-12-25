'use client';

// The bar above every page, straight on the page background with no fill or line of its own: where you are (a trail you can click back up), what waits for you,
// what the factory is doing, search, theme and sign-out.

import { Activity, BookText, ChevronLeft, ChevronRight, CircleDollarSign, Factory, GitPullRequest, Layers, LayoutGrid, ListChecks, Menu, Monitor, Moon, Plus, Search, SlidersHorizontal, Sun, Workflow, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { ProjectSummary } from '@api/types.ts';
import { postAction } from '../lib/api';
import { needsYou } from '../lib/nav';
import { crumbs, type Crumb } from '../lib/crumbs';
import type { Route } from '../lib/route';
import { applyTheme, storedChoice, type ThemeChoice } from '../lib/theme';
import { useSession } from './LiveProvider';
import { QueueIndicator } from './QueueIndicator';
import { Initial } from './ProjectSwitcher';
import { CRUMB_EVENT, crumbTitle, openPalette, THEME_EVENT, type CrumbTitle } from './shellEvents';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from './ui/dropdown-menu';

/** The palette's keys as this computer writes them. */
function useShortcut(): string {
  const [keys, setKeys] = useState('⌘K');
  useEffect(() => {
    if (!/Mac|iPhone|iPad/.test(navigator.platform)) setKeys('Ctrl K');
  }, []);
  return keys;
}

const ICONS: Record<Exclude<Crumb['icon'], 'project'>, LucideIcon> = {
  home: LayoutGrid,
  workflow: Workflow,
  tasks: ListChecks,
  prs: GitPullRequest,
  activity: Activity,
  spend: CircleDollarSign,
  settings: SlidersHorizontal,
  queue: Layers,
  ledger: BookText,
  factory: Factory,
  new: Plus,
};

/** Where you are: every level a link with a hover pill, the page you are on as the bar's title. */
function Trail({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
      <ol className="flex min-w-0 items-center gap-0.5 text-sm">
        {items.map((c, i) => {
          const last = i === items.length - 1;
          const parent = i === items.length - 2;
          const Icon = c.icon === 'project' ? null : ICONS[c.icon];
          const body = (
            <>
              {parent && <ChevronLeft aria-hidden className="-ml-1 size-3.5 shrink-0 lg:hidden" />}
              {c.icon === 'project' ? <Initial id={c.label} tiny /> : Icon && <Icon aria-hidden className={`size-3.5 shrink-0 ${last && i > 0 ? 'max-sm:hidden' : ''}`} />}
              <span className={last ? 'shrink-0 font-display text-[17px] font-medium tracking-[-0.03em] text-ink sm:text-xl' : `truncate ${parent ? 'max-sm:sr-only' : ''}`}>{c.label}</span>
              {c.title && <span className="truncate text-sm font-normal text-faint">{c.title}</span>}
            </>
          );
          // Below desktop width only the parent and the page stay, the parent marked as the way back;
          // on a phone the parent shrinks to its icon.
          const shrink = last ? 'min-w-0 shrink' : parent ? 'max-w-48 shrink-0' : 'max-w-48 shrink-0 max-lg:hidden';
          return (
            <li key={i} className={`flex items-center gap-0.5 ${shrink}`}>
              {i > 0 && <ChevronRight aria-hidden className={`size-3.5 shrink-0 text-faint ${parent ? 'max-lg:hidden' : ''}`} />}
              {c.href ? (
                <Link href={c.href} className="flex h-7 min-w-0 items-center gap-1.5 rounded-[7px] px-2 text-[13px] text-dim hover:bg-sunk hover:text-ink focus-visible:outline-2 focus-visible:outline-masna">
                  {body}
                </Link>
              ) : (
                <span aria-current="page" className="flex h-7 min-w-0 items-center gap-2 px-2 text-ink">
                  {body}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

const THEME_ICON: Record<ThemeChoice, LucideIcon> = { dark: Moon, light: Sun, system: Monitor };

/** One button for the theme; the menu offers dark, light or follow the system. */
function ThemeMenu() {
  const [choice, setChoice] = useState<ThemeChoice>('system');
  useEffect(() => {
    const c = storedChoice();
    setChoice(c);
    applyTheme(c); // re-attaches the OS listener for "system"
    const sync = (e: Event) => setChoice((e as CustomEvent<ThemeChoice>).detail);
    window.addEventListener(THEME_EVENT, sync);
    return () => window.removeEventListener(THEME_EVENT, sync);
  }, []);
  const pick = (c: string) => {
    setChoice(c as ThemeChoice);
    applyTheme(c as ThemeChoice);
  };
  const Icon = THEME_ICON[choice];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={`Theme: ${choice}`} className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-panel text-dim shadow-card hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-masna">
        <Icon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuRadioGroup value={choice} onValueChange={pick}>
          {(['dark', 'light', 'system'] as const).map((c) => {
            const I = THEME_ICON[c];
            return (
              <DropdownMenuRadioItem key={c} value={c} className="gap-2">
                <I aria-hidden className="size-4 text-dim" />
                {c === 'system' ? 'Match system' : c === 'dark' ? 'Dark' : 'Light'}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SignOut() {
  const { session } = useSession();
  if (!session?.passwordSet || !session.authed) return null;
  const out = async () => {
    await postAction('/api/logout', {}, session.csrf);
    location.href = '/login';
  };
  return (
    <button type="button" onClick={out} className="whitespace-nowrap text-[13px] text-dim hover:text-ink">
      Sign out
    </button>
  );
}

export function TopBar({ route, project, projects, onMenu }: { route: Route | null; project: string | null; projects: ProjectSummary[] | null; onMenu(): void }) {
  const key = route?.kind === 'pr' ? `pr:${route.project}#${route.pr}` : route?.kind === 'task' ? `task:${route.project}#${route.task}` : '';
  const [named, setNamed] = useState<CrumbTitle | null>(null);
  useEffect(() => {
    setNamed(crumbTitle());
    const on = (e: Event) => setNamed((e as CustomEvent<CrumbTitle>).detail);
    window.addEventListener(CRUMB_EVENT, on);
    return () => window.removeEventListener(CRUMB_EVENT, on);
  }, []);
  const c = crumbs(route, project, named && named.key === key ? named.title : undefined);
  const current = projects?.find((p) => p.id === project);
  const waiting = current ? needsYou(current) : null;
  const total = waiting ? waiting.tasks + waiting.prs : 0;
  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 bg-sunk px-3 md:static md:pr-2.5 md:pl-1">
      <button type="button" onClick={onMenu} aria-label="Open menu" className="grid size-9 shrink-0 place-items-center rounded-md text-dim hover:bg-sunk hover:text-ink focus-visible:outline-2 focus-visible:outline-masna md:hidden">
        <Menu aria-hidden className="size-5" />
      </button>
      <Trail items={c} />
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {project && total > 0 && (
          <Link
            href={waiting!.prs ? `/p/${encodeURIComponent(project)}/prs` : `/p/${encodeURIComponent(project)}/tasks`}
            title={[waiting!.tasks && `${waiting!.tasks} task${waiting!.tasks === 1 ? '' : 's'}`, waiting!.prs && `${waiting!.prs} pull request${waiting!.prs === 1 ? '' : 's'}`].filter(Boolean).join(' and ') + ' waiting for you'}
            className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[10px] bg-you-bg px-3 text-xs font-semibold text-you hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-masna"
          >
            <span aria-hidden className="size-1.5 rounded-full bg-you" />
            {total}
            <span className="max-sm:hidden"> need{total === 1 ? 's' : ''} you</span>
          </Link>
        )}
        <span className="hidden lg:block">
          <QueueIndicator active={route?.kind === 'queue'} />
        </span>
        <button
          type="button"
          onClick={openPalette}
          aria-label={project ? `Search ${project}` : 'Jump or act'}
          className="flex h-8 items-center gap-2 whitespace-nowrap rounded-[10px] bg-panel pr-2 pl-3 text-[13px] text-dim shadow-card hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-masna xl:min-w-60"
        >
          <Search aria-hidden className="size-3.5" />
          <span className="hidden flex-1 text-left xl:inline">{project ? `Search ${project}` : 'Jump or act'}</span>
          <kbd className="code hidden rounded-[5px] bg-sunk px-1.5 py-px text-[0.7rem] text-faint sm:inline">{useShortcut()}</kbd>
        </button>
        <ThemeMenu />
        <SignOut />
      </div>
    </header>
  );
}
