// The top bar's trail: every level from All projects down to the page you are on. Each level but the
// last is a link; the last one is the page itself. Pure, so each page's trail is unit-tested.

import { projectNav, type NavKey } from './nav.ts';
import { inboxHref, prsHref, type Route } from './route.ts';

export interface Crumb {
  label: string;
  /** Absent on the page you are on. */
  href?: string;
  /** The sidebar icon for this level; 'project' shows the project's initial instead. */
  icon: NavKey | 'home' | 'prs' | 'ledger' | 'computer' | 'project' | 'new';
  /** A title shown after the label, such as a PR's title. */
  title?: string;
}

const ROOT: Crumb = { label: 'All projects', href: '/', icon: 'home' };

/** `title` is the PR's or task's title once its page has loaded it. */
export function crumbs(route: Route | null, project: string | null, title?: string): Crumb[] {
  if (!route) return [];
  // A project's name leads to its Inbox, the project's home.
  const proj = (p: string): Crumb => ({ label: p, href: inboxHref(p), icon: 'project' });
  const page = (p: string, key: NavKey): Crumb => {
    const item = projectNav(p).find((i) => i.key === key)!;
    return { label: item.label, href: item.href, icon: key };
  };
  const here = (c: Crumb, extra?: Partial<Crumb>): Crumb => ({ ...c, href: undefined, ...extra });
  const prs = (p: string): Crumb => ({ label: 'Pull requests', href: prsHref(p), icon: 'prs' });
  switch (route.kind) {
    case 'home':
      return [here(ROOT)];
    case 'project': {
      const p = route.project;
      // The list of pull requests is reached from Tasks.
      if (route.tab === 'prs') return [ROOT, proj(p), page(p, 'tasks'), here(prs(p))];
      const key: NavKey = route.tab === 'spend' || route.tab === 'activity' || route.tab === 'ledger' ? 'insights' : route.tab;
      return [ROOT, proj(p), here(page(p, key))];
    }
    case 'insights':
      // Insights for every project hangs off All projects, as this computer's settings do.
      return route.project ? [ROOT, proj(route.project), here(page(route.project, 'insights'))] : [ROOT, { label: 'Insights', icon: 'insights' }];
    case 'pr':
      return [ROOT, proj(route.project), prs(route.project), { label: `#${route.pr}`, icon: 'prs', title }];
    case 'task':
      return [ROOT, proj(route.project), page(route.project, 'tasks'), { label: `#${route.task}`, icon: 'tasks', title }];
    case 'newTask': {
      const p = route.project ?? project;
      return p ? [ROOT, proj(p), page(p, 'tasks'), { label: 'New task', icon: 'new' }] : [ROOT, { label: 'New task', icon: 'new' }];
    }
    case 'tasks':
      return route.project ? [ROOT, proj(route.project), here(page(route.project, 'tasks'))] : [ROOT, { label: 'Tasks', icon: 'tasks' }];
    case 'ledger':
      return [ROOT, { label: 'Ledger', icon: 'ledger' }];
    case 'getStarted':
      return [ROOT, { label: 'Get started', icon: 'computer' }];
    case 'queue':
    case 'factory':
      // The settings shared by every project (the Queue is a section of them): named for where they apply.
      return [ROOT, { label: 'This computer', icon: 'computer' }];
    default:
      return [];
  }
}

/** The header bar: the page's name, then one sentence saying what the page is. */
export interface PageHead {
  title: string;
  sub: string;
}

const acrossProjects = (n: number): string => (n === 2 ? ', across both projects' : n > 2 ? `, across all ${n} projects` : '');

/** Insights says whose numbers they are: one project's by its name, or every project's. */
const insightsHead = (project: string | undefined, n: number): PageHead => ({
  title: 'Insights',
  sub: project ? `What got merged in ${project}, what it cost, and how much of it needed you` : `What got merged, what it cost, and how much of it needed you${acrossProjects(n)}`,
});

/**
 * What the header bar says on each page. A task or a pull request keeps the name of the list it
 * belongs to (the page itself shows where you are); the Inbox says whose it is.
 * `projectCount` is how many projects this computer has, for the Inbox of all of them.
 * `picked` is the one project the page for all of them is filtered to, if it is.
 */
export function pageHead(route: Route | null, projectCount = 0, picked?: string): PageHead | null {
  if (!route) return null;
  const tasks: PageHead = { title: 'Tasks', sub: 'Every request, from the day you asked to the merge' };
  const prs: PageHead = { title: 'Pull requests', sub: 'Every pull request Masna judged, with or without a task' };
  switch (route.kind) {
    case 'home':
      return { title: 'Inbox', sub: `Everything waiting for you${acrossProjects(projectCount)}` };
    case 'project':
      switch (route.tab) {
        case 'inbox':
          return { title: 'Inbox', sub: `Everything waiting for you in ${route.project}` };
        case 'tasks':
          return tasks;
        case 'prs':
          return prs;
        case 'rules':
          return { title: 'Rules', sub: 'What agents follow and what needs you' };
        case 'workflow':
          return { title: 'Workflow', sub: 'The steps each task takes and the rules that decide what needs you' };
        case 'settings':
          return { title: 'Settings', sub: 'This project, its connections, and this computer' };
        default:
          return insightsHead(route.project, projectCount);
      }
    case 'insights':
      return insightsHead(route.project ?? picked, projectCount);
    case 'task':
    case 'tasks':
      return tasks;
    case 'pr':
      return prs;
    case 'newTask':
      return { title: 'New task', sub: 'Write what should change; Masna takes it to a pull request' };
    case 'ledger':
      return { title: 'Ledger', sub: 'Everything Masna recorded, on every project' };
    case 'queue':
    case 'factory':
      return { title: 'Settings', sub: 'This computer: its projects, connections and the queue' };
    case 'getStarted':
      return { title: 'Get started', sub: 'What is left before Masna can run a task' };
    case 'notFound':
      return { title: 'Not found', sub: '' };
    default:
      return null;
  }
}
