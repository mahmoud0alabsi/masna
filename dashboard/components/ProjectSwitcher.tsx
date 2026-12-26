'use client';

// Top of the sidebar: the project you are in, and a menu to switch to another one.

import { ChevronsUpDown, FolderOpen, LayoutGrid, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { ProjectSummary } from '@api/types.ts';
import { needsYouCount, projectSubtitle } from '../lib/nav';
import { inboxHref } from '../lib/route';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu';

export function Initial({ id, small, tiny }: { id: string; small?: boolean; tiny?: boolean }) {
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-md bg-sunk font-semibold text-ink shadow-[inset_0_0_0_1px_var(--line-2)] ${tiny ? 'size-4 rounded text-[0.6rem]' : small ? 'size-5 text-[10.5px]' : 'size-[26px] rounded-[7px] text-xs'}`}>
      {id.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function ProjectSwitcher({ project, projects, collapsed }: { project: string | null; projects: ProjectSummary[] | null; collapsed: boolean }) {
  const router = useRouter();
  const current = projects?.find((p) => p.id === project) ?? null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        title={collapsed ? (project ?? 'Choose a project') : undefined}
        className={`flex items-center gap-[9px] rounded-lg text-left hover:bg-sunk focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-masna ${collapsed ? 'justify-center p-1' : 'w-full px-2 py-1.5'}`}
        aria-label={project ? `Project ${project}. Switch project` : 'Choose a project'}
      >
        {project ? <Initial id={project} small={!collapsed} /> : <span aria-hidden className={`grid shrink-0 place-items-center rounded-md bg-sunk text-dim shadow-[inset_0_0_0_1px_var(--line-2)] ${collapsed ? 'size-[26px]' : 'size-5'}`}><FolderOpen className="size-3" /></span>}
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] leading-[1.2] font-semibold">{project ?? 'All projects'}</span>
              {/* The repository's name is in the menu, beside each project. */}
              {current ? (
                <span className="block truncate text-xs leading-[1.2] text-dim">{projectSubtitle(projects?.length ?? 1, current.repo)}</span>
              ) : (
                !project && projects && <span className="block truncate text-xs leading-[1.2] text-dim">{projects.length === 1 ? '1 project' : `${projects.length} projects`}</span>
              )}
            </span>
            <ChevronsUpDown aria-hidden className="size-3.5 shrink-0 text-faint" />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {(projects ?? []).map((p) => {
          const waiting = needsYouCount(p);
          return (
            <DropdownMenuItem key={p.id} onSelect={() => router.push(inboxHref(p.id))} className={`gap-2.5 py-2 ${p.id === project ? 'bg-sunk' : ''}`}>
              <Initial id={p.id} small />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{p.id}</span>
                <span className="code block truncate text-[11px] text-dim">{p.repo}</span>
              </span>
              {waiting > 0 && (
                <span className="min-w-5 rounded-[5px] bg-you-bg px-1.5 text-center text-[11.5px] font-semibold text-you" title={`${waiting} waiting for you`}>
                  {waiting}
                </span>
              )}
            </DropdownMenuItem>
          );
        })}
        {projects?.length ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem onSelect={() => router.push('/')} className={`gap-2.5 py-2 ${project ? 'text-dim' : 'bg-sunk'}`}>
          <LayoutGrid aria-hidden className="size-4" />
          All projects
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => router.push('/settings#projects')} className="gap-2.5 py-2 text-dim">
          <Plus aria-hidden className="size-4" />
          Add project
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
