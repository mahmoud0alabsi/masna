// The top bar's trail: every level from All projects down to the page you are on. Each level but the
// last is a link; the last one is the page itself. Pure, so each page's trail is unit-tested.

import { factoryNav, projectNav, type NavKey } from './nav.ts';
import type { Route } from './route.ts';

export interface Crumb {
  label: string;
  /** Absent on the page you are on. */
  href?: string;
  /** The sidebar icon for this level; 'project' shows the project's initial instead. */
  icon: NavKey | 'project' | 'new';
  /** A title shown after the label, such as a PR's title. */
  title?: string;
}

const ROOT: Crumb = { label: 'All projects', href: '/', icon: 'home' };

/** `title` is the PR's or task's title once its page has loaded it. */
export function crumbs(route: Route | null, project: string | null, title?: string): Crumb[] {
  if (!route) return [];
  const proj = (p: string): Crumb => ({ label: p, href: `/p/${encodeURIComponent(p)}`, icon: 'project' });
  const page = (p: string, key: NavKey): Crumb => {
    const item = projectNav(p, { tasksNeedYou: 0, prsNeedYou: 0 }).find((i) => i.key === key)!;
    return { label: item.label, href: item.href, icon: key };
  };
  const here = (c: Crumb, extra?: Partial<Crumb>): Crumb => ({ ...c, href: undefined, ...extra });
  const factory = (key: NavKey): Crumb[] => {
    const item = factoryNav().find((i) => i.key === key)!;
    return [here({ label: item.label, icon: key })];
  };
  switch (route.kind) {
    case 'home':
      return [here(ROOT)];
    case 'project':
      return [ROOT, proj(route.project), here(page(route.project, route.tab))];
    case 'insights':
      return [ROOT, proj(route.project), { label: 'Insights', icon: 'spend' }];
    case 'pr':
      return [ROOT, proj(route.project), page(route.project, 'prs'), { label: `#${route.pr}`, icon: 'prs', title }];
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
    case 'queue':
      return factory('queue');
    case 'factory':
      // The settings shared by every project: named for where they apply, not for the product.
      return [{ label: 'This computer', icon: 'factory' }];
    default:
      return [];
  }
}
