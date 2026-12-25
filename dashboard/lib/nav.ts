// The sidebar: which pages a project has, which one is open, and whether the sidebar is folded.
// Pure, so the rules are tested without a browser.

import type { ProjectSummary } from '@api/types.ts';
import type { Route } from './route.ts';

export type NavKey = 'home' | 'workflow' | 'tasks' | 'prs' | 'activity' | 'spend' | 'settings' | 'queue' | 'ledger' | 'factory';
export interface NavItem {
  key: NavKey;
  label: string;
  href: string;
  badge?: { n: number; tone: 'needs' | 'plain' };
}

export const SIDEBAR_KEY = 'sf-sidebar';

const needs = (n: number): Pick<NavItem, 'badge'> => (n > 0 ? { badge: { n, tone: 'needs' } } : {});

/** The pages of one project, in sidebar order. */
export function projectNav(project: string, counts: { tasksNeedYou: number; prsNeedYou: number }): NavItem[] {
  const base = `/p/${encodeURIComponent(project)}`;
  return [
    { key: 'workflow', label: 'Workflow', href: base },
    { key: 'tasks', label: 'Tasks', href: `${base}/tasks`, ...needs(counts.tasksNeedYou) },
    { key: 'prs', label: 'Pull requests', href: `${base}/prs`, ...needs(counts.prsNeedYou) },
    { key: 'activity', label: 'Activity', href: `${base}/activity` },
    { key: 'spend', label: 'Spend', href: `${base}/spend` },
    { key: 'ledger', label: 'Ledger', href: `${base}/ledger` },
    { key: 'settings', label: 'Settings', href: `${base}/settings` },
  ];
}

/** Pages that cover every project on this machine. */
export function factoryNav(): NavItem[] {
  return [
    { key: 'home', label: 'All projects', href: '/' },
    { key: 'queue', label: 'Queue', href: '/queue' },
    { key: 'factory', label: 'Factory settings', href: '/settings' },
  ];
}

export function activeKey(route: Route | null): NavKey | null {
  if (!route) return null;
  switch (route.kind) {
    case 'project':
      return route.tab;
    case 'pr':
      return 'prs';
    case 'task':
      return 'tasks';
    case 'newTask':
    case 'tasks':
      return route.project ? 'tasks' : null;
    case 'home':
      return 'home';
    case 'queue':
    case 'factory':
      return route.kind;
    default:
      return null;
  }
}

export function readCollapsed(v: string | null): boolean {
  return v === 'collapsed';
}

/** What waits for you in a project: plans to approve or stuck tasks, and PRs the gate stopped.
 *  The engine's needsYou counts both, so the PRs are what is left after the tasks. */
export function needsYou(p: Pick<ProjectSummary, 'signals' | 'now'>): { tasks: number; prs: number } {
  const tasks = p.now.filter((n) => n.kind === 'awaiting_approval' || n.kind === 'stuck').length;
  return { tasks, prs: Math.max(0, p.signals.needsYou - tasks) };
}

/** The part of a key press the sidebar shortcut looks at. */
export interface KeyPress {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

/** Whether a key press folds or opens the sidebar: `[` alone, or Ctrl+B (Cmd+B on a Mac).
 *  Never while the person is typing, where `[` is a character and Ctrl+B means bold. */
export function togglesSidebar(e: KeyPress, typing: boolean): boolean {
  if (typing || e.altKey) return false;
  const mod = Boolean(e.metaKey || e.ctrlKey);
  if (e.key === '[') return !mod;
  return mod && !e.shiftKey && e.key.toLowerCase() === 'b';
}
