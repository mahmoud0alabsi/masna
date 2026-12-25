'use client';

// The left sidebar: the current project, New task, and the project's five pages (with no project
// open: the Inbox of every project and this computer's settings). It sits straight on the page
// background, with no panel of its own. Folds to a strip of icons; the choice is remembered.

import { ChartLine, Inbox, ListChecks, PanelLeft, Plus, SlidersHorizontal, Workflow, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { ProjectSummary } from '@api/types.ts';
import { factoryLive } from '../lib/projects';
import { activeKey, homeNav, needsYouTotal, projectNav, runningTasks, type NavItem, type NavKey } from '../lib/nav';
import type { Route } from '../lib/route';
import { MasnaLogo, MasnaSymbol } from './MasnaMark';
import { ProjectSwitcher } from './ProjectSwitcher';
import { StatusLight } from './StatusLight';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';
import { useNow } from './useNow';

export const NAV_ICONS: Record<NavKey, LucideIcon> = {
  inbox: Inbox,
  tasks: ListChecks,
  workflow: Workflow,
  insights: ChartLine,
  settings: SlidersHorizontal,
};

const RING = 'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-masna';

function Item({ item, active, collapsed, onNavigate }: { item: NavItem; active: boolean; collapsed: boolean; onNavigate?: () => void }) {
  const Icon = NAV_ICONS[item.key];
  const link = (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? `${item.label}${item.note ? `, ${item.note}` : ''}${item.badge ? `, ${item.badge} need${item.badge === 1 ? 's' : ''} you` : ''}` : undefined}
      className={`relative flex items-center rounded-[7px] text-[13px] font-[450] ${RING} ${collapsed ? 'h-8 w-[34px] justify-center' : 'gap-[9px] px-[9px] py-1.5'} ${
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
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{item.label}</TooltipContent>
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

/** Opens the page where a task is written: the project's own, or the one that asks which project. */
function NewTask({ href, collapsed, onNavigate }: { href: string; collapsed: boolean; onNavigate?: () => void }) {
  const link = (
    <Link
      href={href}
      onClick={onNavigate}
      aria-label={collapsed ? 'New task' : undefined}
      className={`flex shrink-0 items-center rounded-lg bg-sunk text-[13px] font-medium text-ink ring-1 ring-line ring-inset hover:ring-line-2 ${RING} ${collapsed ? 'h-8 w-[34px] justify-center' : 'gap-2 px-2.5 py-1.5'}`}
    >
      <Plus aria-hidden className={collapsed ? 'size-4' : 'size-[15px]'} />
      {!collapsed && 'New task'}
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">New task</TooltipContent>
    </Tooltip>
  );
}

function Live({ projects, collapsed }: { projects: ProjectSummary[] | null; collapsed: boolean }) {
  const now = useNow(15_000);
  const live = projects ? factoryLive(projects, now) : null;
  if (!live) return null;
  if (collapsed)
    return (
      <span title={live.label} className="flex justify-center p-1.5">
        <StatusLight tone={live.tone} pulse={live.pulse} label="" />
        <span className="sr-only">{live.label}</span>
      </span>
    );
  return <StatusLight tone={live.tone} pulse={live.pulse} label={live.label} className={`gap-2.5 px-2.5 py-[7px] text-[13px] font-medium ${live.tone === 'stuck' ? 'text-bad' : 'text-dim'}`} />;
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
      <div className={`flex shrink-0 items-center ${collapsed ? 'flex-col gap-2.5' : 'mb-1.5 h-7 justify-between pl-2'}`}>
        <Link href="/" onClick={onNavigate} aria-label="Masna, all projects" title="All projects" className={`rounded-md ${RING}`}>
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
      <div className="mt-auto flex w-full flex-col pt-3">
        <Live projects={projects} collapsed={collapsed} />
      </div>
    </div>
  );
}
