// The sidebar: which pages a project has, which one is open, and whether the sidebar is folded.
// Pure, so the rules are tested without a browser.

import type { ProjectSummary } from '@api/types.ts';

import { COMPUTER_SETTINGS, inboxHref, insightsHref, tasksHref, workflowHref, type Route } from './route.ts';

export type NavKey = 'inbox' | 'tasks' | 'workflow' | 'insights' | 'settings';
export interface NavItem {
  key: NavKey;
  label: string;
  href: string;
  /** How many things wait for you: only ever on Inbox. */
  badge?: number;
  /** A quiet note after the label: how many tasks agents are on, on Tasks. */
  note?: string;
}

export const SIDEBAR_KEY = 'sf-sidebar';

/**
 * How many things in a project wait for you. This is the one count: the header pill, the sidebar's
 * Inbox badge, the project switcher and the Inbox's "Needs you" heading all call it, so they
 * cannot disagree. It is the engine's own count of what it marked as needing a person: plans and
 * tests to approve, stuck tasks, pull requests waiting for a review or held by failing CI, and a
 * merge whose result on main is unclear.
 */
export function needsYouCount(p: Pick<ProjectSummary, 'signals'>): number {
  const n = p.signals?.needsYou;
  return typeof n === 'number' && n > 0 ? Math.floor(n) : 0;
}

/** The same count for the page you are on: one project's, or every project's when none is open. */
export function needsYouTotal(projects: Pick<ProjectSummary, 'id' | 'signals'>[] | null | undefined, project?: string | null): number {
  return (projects ?? []).filter((p) => !project || p.id === project).reduce((n, p) => n + needsYouCount(p), 0);
}

/** How many of a project's tasks an agent is planning, building, reviewing or fixing right now. */
export function runningTasks(p: Pick<ProjectSummary, 'now'> | null | undefined): number {
  return (p?.now ?? []).filter((n) => n.kind !== 'awaiting_approval' && n.kind !== 'stuck').length;
}

const badge = (n: number): Pick<NavItem, 'badge'> => (n > 0 ? { badge: n } : {});

/** The five pages of one project, in sidebar order. */
export function projectNav(project: string, needsYou = 0, running = 0): NavItem[] {
  return [
    { key: 'inbox', label: 'Inbox', href: inboxHref(project), ...badge(needsYou) },
    { key: 'tasks', label: 'Tasks', href: tasksHref(project), ...(running > 0 ? { note: `${running} running` } : {}) },
    { key: 'workflow', label: 'Workflow', href: workflowHref(project) },
    { key: 'insights', label: 'Insights', href: insightsHref(project) },
    { key: 'settings', label: 'Settings', href: `/p/${encodeURIComponent(project)}/settings` },
  ];
}

/** With no project open: the Inbox of every project, and the settings of this computer. */
export function homeNav(needsYou = 0): NavItem[] {
  return [
    { key: 'inbox', label: 'Inbox', href: inboxHref(), ...badge(needsYou) },
    { key: 'settings', label: 'Settings', href: COMPUTER_SETTINGS },
  ];
}

/** The sidebar item a page belongs under. A pull request sits under Tasks; the Queue under Settings. */
export function activeKey(route: Route | null): NavKey | null {
  if (!route) return null;
  switch (route.kind) {
    case 'home':
      return 'inbox';
    case 'project':
      if (route.tab === 'prs') return 'tasks';
      // The old Spend, Activity and Ledger addresses are tabs of Insights now.
      return route.tab === 'spend' || route.tab === 'activity' || route.tab === 'ledger' ? 'insights' : route.tab;
    case 'insights':
      return 'insights';
    case 'pr':
    case 'task':
      return 'tasks';
    case 'newTask':
    case 'tasks':
      return route.project ? 'tasks' : null;
    case 'queue':
    case 'factory':
      return 'settings';
    default:
      return null;
  }
}

export function readCollapsed(v: string | null): boolean {
  return v === 'collapsed';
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
