// The sidebar: which pages a project has, which one is open, and whether the sidebar is folded.
// Pure, so the rules are tested without a browser.

import type { ProjectSummary } from '@api/types.ts';

import { ALL_INSIGHTS, COMPUTER_SETTINGS, GET_STARTED, inboxHref, insightsHref, tasksHref, rulesPageHref, workflowHref, type Route } from './route.ts';
import type { SetupLeft } from './setup.ts';

export type NavKey = 'inbox' | 'tasks' | 'workflow' | 'rules' | 'insights' | 'settings' | 'getStarted';
export interface NavItem {
  key: NavKey;
  label: string;
  href: string;
  /** How many things wait for you: only ever on Inbox. */
  badge?: number;
  /** A quiet note after the label: how many tasks agents are on, on Tasks. */
  note?: string;
  /** How many setup steps are left: only ever on Get started. */
  steps?: number;
  /** Whether those steps are ones a task cannot run without, or only optional ones. */
  stepsKind?: 'required' | 'optional';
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

/** The six pages of one project, in sidebar order. */
export function projectNav(project: string, needsYou = 0, running = 0): NavItem[] {
  return [
    { key: 'inbox', label: 'Inbox', href: inboxHref(project), ...badge(needsYou) },
    { key: 'tasks', label: 'Tasks', href: tasksHref(project), ...(running > 0 ? { note: `${running} running` } : {}) },
    { key: 'workflow', label: 'Workflow', href: workflowHref(project) },
    { key: 'rules', label: 'Rules', href: rulesPageHref(project) },
    { key: 'insights', label: 'Insights', href: insightsHref(project) },
    { key: 'settings', label: 'Settings', href: `/p/${encodeURIComponent(project)}/settings` },
  ];
}

/** With no project open: the Inbox of every project, Insights for all of them, and the settings of this computer. */
export function homeNav(needsYou = 0): NavItem[] {
  return [
    { key: 'inbox', label: 'Inbox', href: inboxHref(), ...badge(needsYou) },
    { key: 'insights', label: 'Insights', href: ALL_INSIGHTS },
    { key: 'settings', label: 'Settings', href: COMPUTER_SETTINGS },
  ];
}

/** Where the browser keeps which optional steps were left when Get started was hidden from the sidebar. */
export const SETUP_HIDDEN_KEY = 'masna.setupNav.hidden';

/**
 * Get started, the first item of every sidebar while any setup step is left: with the count of the
 * steps a task cannot run without, or else of the optional ones. Optional steps may be left for good,
 * so the item can be hidden then (`hidden` names the steps that were left); it comes back when a
 * step a task needs appears, or an optional one that was not there. Gone once nothing is left.
 */
export function setupNav(left: SetupLeft | null, hidden: string | null = null): NavItem | null {
  if (!left) return null;
  const item = { key: 'getStarted' as const, label: 'Get started', href: GET_STARTED };
  if (left.required) return { ...item, steps: left.required, stepsKind: 'required' };
  if (!left.optional || hidden === left.sig) return null;
  return { ...item, steps: left.optional, stepsKind: 'optional' };
}

/** Whether Get started can be hidden from the sidebar now: only optional steps are left. */
export function canHideSetup(left: SetupLeft | null): boolean {
  return Boolean(left && !left.required && left.optional);
}

/** What the count on the Get started item says in words. */
export function stepsLeftText(item: Pick<NavItem, 'steps' | 'stepsKind'>): string {
  const n = item.steps ?? 0;
  return `${n} ${item.stepsKind === 'optional' ? 'optional ' : ''}step${n === 1 ? '' : 's'} left`;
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
    case 'getStarted':
      return 'getStarted';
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

/** Whether a key press opens the New task page: `N` alone, never while typing or with a dialog open. */
export function opensNewTask(e: KeyPress, blocked: boolean): boolean {
  if (blocked || e.metaKey || e.ctrlKey || e.altKey) return false;
  return e.key.toLowerCase() === 'n';
}

/** Which way a key press moves the Inbox selection: `J` down (1), `K` up (-1), anything else nowhere (0). */
export function inboxStep(e: KeyPress, blocked: boolean): -1 | 0 | 1 {
  if (blocked || e.metaKey || e.ctrlKey || e.altKey) return 0;
  const k = e.key.toLowerCase();
  return k === 'j' ? 1 : k === 'k' ? -1 : 0;
}

/**
 * The row a step lands on. With nothing selected (or a selection that left the list) `J` takes the
 * first row and `K` the last; at either end the selection stays where it is. Null when there are no rows.
 */
export function moveSelection<T>(rows: readonly T[], current: T | null | undefined, step: -1 | 1): T | null {
  if (!rows.length) return null;
  const at = current === null || current === undefined ? -1 : rows.indexOf(current);
  if (at < 0) return step > 0 ? rows[0] : rows[rows.length - 1];
  return rows[Math.min(rows.length - 1, Math.max(0, at + step))];
}

/** What the workers are doing, as /api/queue/counts gives it. `capacity` is absent from an engine older than this dashboard. */
export interface QueueNow {
  jobs: number;
  agents: number;
  waiting: number;
  failed: number;
  capacity?: { jobs: number; agents: number };
}

export interface EngineStatus {
  /** The dot's colour: an agent at work, Masna's own jobs, something waiting, something broken, or nothing. */
  tone: 'agent' | 'masna' | 'you' | 'bad' | 'idle';
  label: string;
  /** "1 of 2 agents, 0 of 8 jobs": how much of the room is used. Empty when the engine does not say. */
  sub: string;
}

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/**
 * The header's status pill: what is broken first, then who works, then what waits, else idle.
 * No counts at all (`null`) means the engine did not answer.
 */
export function engineStatus(q: QueueNow | null, pollFailed = ''): EngineStatus {
  if (!q) return { tone: 'bad', label: 'Masna is not answering', sub: '' };
  const sub = q.capacity ? `${q.agents} of ${many(q.capacity.agents, 'agent')}, ${q.jobs} of ${many(q.capacity.jobs, 'job')}` : '';
  if (pollFailed) return { tone: 'bad', label: pollFailed, sub };
  if (q.failed > 0) return { tone: 'bad', label: `${many(q.failed, 'job')} gave up`, sub };
  if (q.agents > 0) return { tone: 'agent', label: `${many(q.agents, 'agent')} working`, sub };
  if (q.jobs > 0) return { tone: 'masna', label: `${many(q.jobs, 'job')} running`, sub };
  if (q.waiting > 0) return { tone: 'you', label: `${q.waiting} waiting to start`, sub };
  return { tone: 'idle', label: 'Idle', sub };
}

/**
 * The name on the person row, from who the session acts as. A GitHub no-reply address
 * (`123+login@users.noreply.github.com`) gives the login, another address its part before the @,
 * anything else is shown as it is. Null when the session names nobody.
 */
export function personName(actor: string | null | undefined): string | null {
  const a = actor?.trim();
  if (!a) return null;
  const at = a.indexOf('@');
  if (at <= 0) return a;
  const local = a.slice(0, at);
  return /@users\.noreply\.github\.com$/i.test(a) ? local.replace(/^\d+\+/, '') || local : local;
}

/** The line under the project's name in the sidebar: how many other projects there are, else its repository. */
export function projectSubtitle(count: number, repo?: string | null): string {
  const others = count - 1;
  if (others >= 1) return `and ${others} more project${others === 1 ? '' : 's'}`;
  return repo ?? '';
}
