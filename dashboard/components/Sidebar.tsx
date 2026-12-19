'use client';

// The left sidebar: the current project, its pages, and the pages that cover the whole factory.
// Folds to icons; the choice is remembered.

import { Activity, BookText, CircleDollarSign, Factory, GitPullRequest, LayoutGrid, Layers, ListChecks, PanelLeftClose, PanelLeftOpen, SlidersHorizontal, Workflow, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { ProjectSummary } from '@api/types.ts';
import { factoryLive } from '../lib/projects';
import { activeKey, factoryNav, needsYou, projectNav, type NavItem, type NavKey } from '../lib/nav';
import type { Route } from '../lib/route';
import { MasnaSymbol } from './MasnaMark';
import { ProjectSwitcher } from './ProjectSwitcher';
import { StatusLight } from './StatusLight';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';
import { useNow } from './useNow';

const ICONS: Record<NavKey, LucideIcon> = {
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
};

function Item({ item, active, collapsed, onNavigate }: { item: NavItem; active: boolean; collapsed: boolean; onNavigate?: () => void }) {
  const Icon = ICONS[item.key];
  const link = (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? `${item.label}${item.badge ? `, ${item.badge.n} need you` : ''}` : undefined}
      className={`relative flex items-center gap-2.5 rounded-md text-sm focus-visible:outline-2 focus-visible:outline-teal ${collapsed ? 'size-10 justify-center' : 'h-9 px-2.5'} ${
        active ? 'bg-raise font-medium text-ink' : 'text-dim hover:bg-raise hover:text-ink'
      }`}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      {!collapsed && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
      {item.badge &&
        (collapsed ? (
          <span className="absolute top-1 right-1 grid h-4 min-w-4 place-items-center rounded-full bg-st-needs px-1 text-[10px] font-semibold text-on-accent">{item.badge.n}</span>
        ) : (
          <span className="rounded-full bg-st-needs/15 px-1.5 text-xs font-semibold text-st-needs">{item.badge.n}</span>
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

function Section({ title, items, active, collapsed, onNavigate }: { title: string; items: NavItem[]; active: NavKey | null; collapsed: boolean; onNavigate?: () => void }) {
  return (
    <nav aria-label={title} className="flex flex-col gap-0.5">
      {collapsed ? <span aria-hidden className="mx-auto my-2 h-px w-6 bg-line" /> : <h2 className="px-2.5 pt-4 pb-1.5 text-xs font-medium text-dim">{title}</h2>}
      {items.map((i) => (
        <Item key={i.key} item={i} active={active === i.key} collapsed={collapsed} onNavigate={onNavigate} />
      ))}
    </nav>
  );
}

function Live({ projects, collapsed }: { projects: ProjectSummary[] | null; collapsed: boolean }) {
  const now = useNow(15_000);
  const live = projects ? factoryLive(projects, now) : null;
  if (!live) return null;
  if (collapsed)
    return (
      <span title={live.label} className="flex justify-center">
        <StatusLight tone={live.tone} pulse={live.pulse} label="" />
        <span className="sr-only">{live.label}</span>
      </span>
    );
  return (
    <StatusLight
      tone={live.tone}
      pulse={live.pulse}
      label={collapsed ? '' : live.label}
      className={`px-2.5 text-xs ${collapsed ? 'justify-center' : ''} ${live.tone === 'stuck' ? 'text-st-stuck' : 'text-dim'}`}
    />
  );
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
  const current = projects?.find((p) => p.id === project);
  const counts = current ? needsYou(current) : { tasks: 0, prs: 0 };
  const Toggle = collapsed ? PanelLeftOpen : PanelLeftClose;
  return (
    <div className={`flex h-full flex-col gap-1 p-3 ${collapsed ? 'items-center' : ''}`}>
      {/* Same height as the top bar, so their bottom lines meet. */}
      <div className={`-mx-3 -mt-3 mb-2 flex h-14 shrink-0 items-center border-b border-line ${collapsed ? 'justify-center px-2' : 'px-3'}`}>
        {!collapsed && (
          <Link href="/" onClick={onNavigate} aria-label="Masna, all projects" title="Masna" className="mr-2 grid size-8 shrink-0 place-items-center rounded-md hover:bg-raise focus-visible:outline-2 focus-visible:outline-teal">
            <MasnaSymbol className="h-[18px] w-auto" />
          </Link>
        )}
        <div className={collapsed ? '' : 'min-w-0 flex-1'}>
          <ProjectSwitcher project={project} projects={projects} collapsed={collapsed} />
        </div>
      </div>
      {project && <Section title="Project" items={projectNav(project, { tasksNeedYou: counts.tasks, prsNeedYou: counts.prs })} active={active} collapsed={collapsed} onNavigate={onNavigate} />}
      <Section title="Factory" items={factoryNav()} active={active} collapsed={collapsed} onNavigate={onNavigate} />
      <div className="mt-auto flex w-full flex-col gap-2 pt-4">
        <Live projects={projects} collapsed={collapsed} />
        {onToggle && (
          <button
            type="button"
            onClick={onToggle}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={`${collapsed ? 'Expand' : 'Collapse'} sidebar ( [ )`}
            className={`flex items-center gap-2.5 rounded-md text-sm text-dim hover:bg-raise hover:text-ink focus-visible:outline-2 focus-visible:outline-teal ${collapsed ? 'size-10 justify-center self-center' : 'h-9 px-2.5'}`}
          >
            <Toggle aria-hidden className="size-4" />
            {!collapsed && (
              <>
                <span className="flex-1 text-left">Collapse sidebar</span>
                <kbd aria-hidden className="code grid h-5 min-w-5 place-items-center rounded border border-line bg-raise px-1 text-[11px] leading-none text-dim">[</kbd>
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
}
