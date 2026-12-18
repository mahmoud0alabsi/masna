'use client';

// Top of the sidebar: the project you are in, and a menu to switch to another one.

import { ChevronsUpDown, FolderOpen, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { ProjectSummary } from '@api/types.ts';
import { needsYou } from '../lib/nav';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu';

export function Initial({ id, small, tiny }: { id: string; small?: boolean; tiny?: boolean }) {
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-md bg-gradient-to-br from-[#0f9f8f] to-[#1f6fd0] font-semibold text-white ${tiny ? 'size-4 rounded text-[0.6rem]' : small ? 'size-6 text-xs' : 'size-8 text-sm'}`}>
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
        className={`flex w-full items-center gap-2.5 rounded-lg text-left hover:bg-raise focus-visible:outline-2 focus-visible:outline-teal ${collapsed ? 'justify-center p-1' : 'border border-line bg-panel px-2 py-1'}`}
        aria-label={project ? `Project ${project}. Switch project` : 'Choose a project'}
      >
        {project ? <Initial id={project} /> : <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-md bg-raise text-dim"><FolderOpen className="size-4" /></span>}
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{project ?? 'Choose a project'}</span>
              {current && <span className="code block truncate text-[11px] text-dim">{current.repo}</span>}
            </span>
            <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-dim" />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {(projects ?? []).map((p) => {
          const n = needsYou(p);
          const waiting = n.tasks + n.prs;
          return (
            <DropdownMenuItem key={p.id} onSelect={() => router.push(`/p/${encodeURIComponent(p.id)}`)} className={`gap-2.5 py-2 ${p.id === project ? 'bg-raise' : ''}`}>
              <Initial id={p.id} small />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{p.id}</span>
                <span className="code block truncate text-[11px] text-dim">{p.repo}</span>
              </span>
              {waiting > 0 && (
                <span className="rounded-full bg-st-needs/15 px-1.5 text-xs font-semibold text-st-needs" title={`${waiting} waiting for you`}>
                  {waiting}
                </span>
              )}
            </DropdownMenuItem>
          );
        })}
        {projects?.length ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem onSelect={() => router.push('/settings#projects')} className="gap-2.5 py-2 text-dim">
          <Plus aria-hidden className="size-4" />
          Add project
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
