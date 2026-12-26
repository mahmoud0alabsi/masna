'use client';

// The left sidebar: the current project, New task, and the project's five pages (with no project
// open: the Inbox of every project and this computer's settings); at the bottom who you are, with
// the theme and sign-out behind your name. What Masna is doing is the pill in the header. It sits straight on the page
// background, with no panel of its own. Folds to a strip of icons; the choice is remembered.

import { ChartLine, CircleDashed, Inbox, ListChecks, LogOut, Monitor, Moon, PanelLeft, Plus, SlidersHorizontal, Sun, Workflow, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { ProjectSummary } from '@api/types.ts';
import { postAction } from '../lib/api';
import { activeKey, homeNav, needsYouTotal, personName, projectNav, runningTasks, setupNav, type NavItem, type NavKey } from '../lib/nav';
import type { Route } from '../lib/route';
import { applyTheme, storedChoice, type ThemeChoice } from '../lib/theme';
import { useSetupReport } from './home/setup/useSetupReport';
import { useSession } from './LiveProvider';
import { MasnaLogo, MasnaSymbol } from './MasnaMark';
import { ProjectSwitcher } from './ProjectSwitcher';
import { THEME_EVENT } from './shellEvents';
import { KBD } from './TopBar';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';

export const NAV_ICONS: Record<NavKey, LucideIcon> = {
  inbox: Inbox,
  tasks: ListChecks,
  workflow: Workflow,
  insights: ChartLine,
  settings: SlidersHorizontal,
  getStarted: CircleDashed,
};

const stepsLeft = (n: number) => `${n} step${n === 1 ? '' : 's'} left`;

const RING = 'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-masna';

function Item({ item, active, collapsed, onNavigate }: { item: NavItem; active: boolean; collapsed: boolean; onNavigate?: () => void }) {
  const Icon = NAV_ICONS[item.key];
  const link = (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? `${item.label}${item.note ? `, ${item.note}` : ''}${item.badge ? `, ${item.badge} need${item.badge === 1 ? 's' : ''} you` : ''}${item.steps ? `, ${stepsLeft(item.steps)}` : ''}` : undefined}
      className={`relative flex items-center rounded-[7px] text-[13px] font-[450] ${RING} ${collapsed ? 'h-8 w-[34px] justify-center' : 'gap-[9px] px-[9px] py-1.5 max-md:py-2.5'} ${
        active ? 'bg-sunk text-ink' : 'text-dim hover:bg-sunk hover:text-ink'
      }`}
    >
      <Icon aria-hidden className={`shrink-0 opacity-80 ${collapsed ? 'size-4' : 'size-[15px]'}`} />
      {!collapsed && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
      {!collapsed && item.note && <span className="shrink-0 text-[11.5px] font-medium text-faint">{item.note}</span>}
      {item.badge &&
        (collapsed ? (
          <span className="absolute -top-1 -right-1.5 grid h-[15px] min-w-[15px] place-items-center rounded-full bg-you px-1 text-[10px] leading-none font-semibold text-on-accent">{item.badge}</span>
        ) : (
          <span className="min-w-5 rounded-[5px] bg-you-bg px-1.5 text-center text-[11.5px] font-semibold text-you">
            {item.badge}
            <span className="sr-only"> need{item.badge === 1 ? 's' : ''} you</span>
          </span>
        ))}
      {/* Setup steps left: a plain amber count, quieter than the Inbox badge; folded, a dot. */}
      {item.steps &&
        (collapsed ? (
          <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-you" />
        ) : (
          <span className="shrink-0 pr-0.5 text-[11.5px] font-semibold text-you">
            {item.steps}
            <span className="sr-only"> step{item.steps === 1 ? '' : 's'} left</span>
          </span>
        ))}
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{item.steps ? `${item.label}: ${stepsLeft(item.steps)}` : item.label}</TooltipContent>
    </Tooltip>
  );
}

function Pages({ items, active, collapsed, onNavigate }: { items: NavItem[]; active: NavKey | null; collapsed: boolean; onNavigate?: () => void }) {
  return (
    <nav aria-label="Pages" className={`mt-1 flex flex-col ${collapsed ? 'w-full items-center gap-[3px]' : 'gap-px'}`}>
      {items.map((i) => (
        <Item key={i.key} item={i} active={active === i.key} collapsed={collapsed} onNavigate={onNavigate} />
      ))}
    </nav>
  );
}

/** Get started, while a task cannot run yet. It reads the setup checks the pages already ask for, and asks itself only when none is known. */
function SetupLine({ active, collapsed, onNavigate }: { active: boolean; collapsed: boolean; onNavigate?: () => void }) {
  const { report } = useSetupReport('', true);
  const item = setupNav(report);
  if (!item) return null;
  return (
    <nav aria-label="Setup" className={`mb-1 flex flex-col ${collapsed ? 'items-center' : ''}`}>
      <Item item={item} active={active} collapsed={collapsed} onNavigate={onNavigate} />
    </nav>
  );
}

/** Opens the page where a task is written: the project's own, or the one that asks which project. `N` does the same. */
function NewTask({ href, collapsed, onNavigate }: { href: string; collapsed: boolean; onNavigate?: () => void }) {
  const link = (
    <Link
      href={href}
      onClick={onNavigate}
      aria-label={collapsed ? 'New task' : undefined}
      aria-keyshortcuts="N"
      className={`flex shrink-0 items-center rounded-lg bg-sunk text-[13px] font-medium text-ink ring-1 ring-line ring-inset hover:ring-line-2 ${RING} ${collapsed ? 'h-8 w-[34px] justify-center' : 'gap-2 px-2.5 py-1.5 max-md:py-2.5'}`}
    >
      <Plus aria-hidden className={collapsed ? 'size-4' : 'size-[15px]'} />
      {!collapsed && (
        <>
          New task
          <kbd aria-hidden className={`${KBD} ml-auto`}>
            N
          </kbd>
        </>
      )}
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">New task (N)</TooltipContent>
    </Tooltip>
  );
}

const THEME_ICON: Record<ThemeChoice, LucideIcon> = { dark: Moon, light: Sun, system: Monitor };
const THEME_NAME: Record<ThemeChoice, string> = { dark: 'Dark', light: 'Light', system: 'Match system' };

/** Who you are here, and the menu behind it: the theme, and sign-out when this Masna has a password. */
function Person({ collapsed }: { collapsed: boolean }) {
  const { session } = useSession();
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
  const name = personName(session?.actor);
  const signedIn = Boolean(session?.passwordSet && session.authed);
  const out = async () => {
    await postAction('/api/logout', {}, session!.csrf);
    location.href = '/login';
  };
  const Icon = THEME_ICON[choice];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${name ?? 'You'}. Theme${signedIn ? ' and sign out' : ''}`}
        title={collapsed ? (name ?? 'Theme') : undefined}
        className={`flex items-center rounded-lg text-left text-[13px] text-dim hover:bg-sunk hover:text-ink ${RING} ${collapsed ? 'p-1' : 'w-full gap-[9px] px-2.5 py-1.5 max-md:py-2.5'}`}
      >
        <span aria-hidden className={`grid shrink-0 place-items-center rounded-full bg-sunk font-semibold text-ink shadow-[inset_0_0_0_1px_var(--line-2)] ${collapsed ? 'size-[26px] text-xs' : 'size-5 text-[10.5px]'}`}>
          {name ? name.slice(0, 1).toUpperCase() : <Icon className="size-3" />}
        </span>
        {!collapsed && <span className="min-w-0 flex-1 truncate">{name ?? 'Theme'}</span>}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-56">
        {session?.actor && (
          <>
            <DropdownMenuLabel className="truncate text-xs font-normal text-faint" title={session.actor}>
              {session.actor}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuRadioGroup value={choice} onValueChange={pick} aria-label="Theme">
          {(['dark', 'light', 'system'] as const).map((c) => {
            const I = THEME_ICON[c];
            return (
              <DropdownMenuRadioItem key={c} value={c} className="gap-2">
                <I aria-hidden className="size-4 text-dim" />
                {THEME_NAME[c]}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
        {signedIn && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={out} className="gap-2">
              <LogOut aria-hidden className="size-4 text-dim" />
              Sign out
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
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

export function Sidebar({
  route,
  project,
  projects,
  collapsed,
  onToggle,
  onNavigate,
}: {
  route: Route | null;
  project: string | null;
  projects: ProjectSummary[] | null;
  collapsed: boolean;
  onToggle?: () => void;
  onNavigate?: () => void;
}) {
  const active = activeKey(route);
  const waiting = needsYouTotal(projects, project);
  // A task needs a project that takes tasks: this one, or any when none is open.
  const takesTasks = (projects ?? []).some((p) => p.pipeline && (!project || p.id === project));
  const newTask = project ? `/p/${encodeURIComponent(project)}/tasks/new` : '/tasks/new';
  const keys = useFoldKeys();
  const what = collapsed ? 'Open sidebar' : 'Collapse sidebar';
  return (
    <div className={`flex h-full flex-col gap-2 overflow-y-auto ${collapsed ? 'items-center px-0 pt-3.5 pb-3' : 'pt-3.5 pr-2 pb-2.5 pl-2.5'}`}>
      {/* The logo goes home; the button beside it (under it when folded) folds the sidebar. */}
      <div className={`flex shrink-0 items-center ${collapsed ? 'flex-col gap-2.5' : 'h-7 justify-between pl-2'}`}>
        <Link href="/" onClick={onNavigate} aria-label="Masna, all projects" title="All projects" className={`sf-tap rounded-md ${RING}`}>
          {collapsed ? <MasnaSymbol className="h-5 w-auto" /> : <MasnaLogo className="h-auto w-[84px]" />}
        </Link>
        {onToggle && (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={!collapsed}
            aria-label={what}
            title={`${what} ([ or ${keys})`}
            className={`grid size-[26px] shrink-0 place-items-center rounded-[7px] text-faint hover:bg-sunk hover:text-ink ${RING}`}
          >
            <PanelLeft aria-hidden className="size-4" />
          </button>
        )}
      </div>
      <ProjectSwitcher project={project} projects={projects} collapsed={collapsed} />
      {takesTasks && <NewTask href={newTask} collapsed={collapsed} onNavigate={onNavigate} />}
      <Pages items={project ? projectNav(project, waiting, runningTasks(projects?.find((p) => p.id === project))) : homeNav(waiting)} active={active} collapsed={collapsed} onNavigate={onNavigate} />
      <div className={`mt-auto flex w-full flex-col pt-3 ${collapsed ? 'items-center' : ''}`}>
        <SetupLine active={active === 'getStarted'} collapsed={collapsed} onNavigate={onNavigate} />
        <Person collapsed={collapsed} />
      </div>
    </div>
  );
}
