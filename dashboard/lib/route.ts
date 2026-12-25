// Every page of the app, parsed from the browser path. Pages read their ids from
// here, never from Next's params: dynamic routes are exported once with a `_` placeholder.

export type ProjectTab = 'workflow' | 'prs' | 'tasks' | 'activity' | 'settings' | 'spend' | 'ledger';

export type Route =
  | { kind: 'home' }
  | { kind: 'login' }
  | { kind: 'ledger' }
  | { kind: 'factory' }
  | { kind: 'queue' }
  | { kind: 'tasks'; project?: string }
  | { kind: 'newTask'; project?: string }
  | { kind: 'project'; project: string; tab: ProjectTab }
  | { kind: 'insights'; project: string }
  | { kind: 'pr'; project: string; pr: number }
  | { kind: 'task'; project: string; task: number }
  | { kind: 'notFound' };

const TABS: ProjectTab[] = ['prs', 'tasks', 'activity', 'settings', 'spend', 'ledger'];
const NOT_FOUND: Route = { kind: 'notFound' };

const id = (s: string): number | null => (/^[1-9]\d{0,9}$/.test(s) ? Number(s) : null);

export function parseRoute(path: string): Route {
  let segs: string[];
  try {
    segs = path.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return NOT_FOUND;
  }
  const [a, b, c, d, ...rest] = segs;
  if (rest.length) return NOT_FOUND;
  if (!a) return { kind: 'home' };
  if (a === 'login' && !b) return { kind: 'login' };
  if (a === 'ledger' && !b) return { kind: 'ledger' };
  if (a === 'settings' && !b) return { kind: 'factory' };
  if (a === 'queue' && !b) return { kind: 'queue' };
  if (a === 'tasks') {
    if (!b) return { kind: 'tasks' };
    if (b === 'new' && !c) return { kind: 'newTask' };
    return NOT_FOUND;
  }
  if (a !== 'p' || !b) return NOT_FOUND;
  const project = b;
  if (!c) return { kind: 'project', project, tab: 'workflow' };
  if (c === 'pipeline' && !d) return { kind: 'project', project, tab: 'workflow' }; // an old link
  if (c === 'insights') return d ? NOT_FOUND : { kind: 'insights', project };
  if (!TABS.includes(c as ProjectTab)) return NOT_FOUND;
  if (!d) return { kind: 'project', project, tab: c as ProjectTab };
  if (c === 'prs') {
    const n = id(d);
    return n ? { kind: 'pr', project, pr: n } : NOT_FOUND;
  }
  if (c === 'tasks') {
    if (d === 'new') return { kind: 'newTask', project };
    const t = id(d);
    return t ? { kind: 'task', project, task: t } : NOT_FOUND;
  }
  return NOT_FOUND;
}

/** Insights is one page per project with three tabs; the open tab is kept in the address as `?tab=`. */
export const INSIGHTS_TABS = ['spend', 'activity', 'ledger'] as const;
export type InsightsTab = (typeof INSIGHTS_TABS)[number];

/** The tab an address asks for. Anything unknown opens the first tab instead of an empty page. */
export function insightsTab(value: string | null | undefined): InsightsTab {
  return INSIGHTS_TABS.find((t) => t === value) ?? 'spend';
}

/** The first tab needs no `?tab=`, so the plain address stays the one people share. */
export function insightsHref(project: string, tab: InsightsTab = 'spend'): string {
  return `/p/${encodeURIComponent(project)}/insights${tab === 'spend' ? '' : `?tab=${tab}`}`;
}

/** Settings for every project on this computer, and its Queue section (the old Queue page). */
export const COMPUTER_SETTINGS = '/settings';
export const QUEUE_SECTION = 'queue';

/**
 * Pages that moved: a project's Spend, Activity and Ledger are tabs of Insights, and the Queue is a
 * section of this computer's settings. Returns where an old address goes now, or null for a page
 * that did not move. Filters in the query string and the #hash come along, so old links still
 * open what they pointed at.
 */
export function movedTo(route: Route, search = '', hash = ''): string | null {
  const q = new URLSearchParams(search);
  if (route.kind === 'queue') {
    const s = q.toString();
    return `${COMPUTER_SETTINGS}${s ? `?${s}` : ''}#${QUEUE_SECTION}`;
  }
  if (route.kind !== 'project') return null;
  const tab = INSIGHTS_TABS.find((t) => t === route.tab);
  if (!tab) return null;
  // The old address decides the tab, whatever a stray ?tab= says.
  q.delete('tab');
  const rest = q.toString();
  const base = insightsHref(route.project, tab);
  return `${base}${rest ? `${base.includes('?') ? '&' : '?'}${rest}` : ''}${hash}`;
}

/** Where to go after signing in: only a page on this site (never another site, never the API). */
export function safeNext(next: string | null): string {
  // Control characters and spaces are refused outright: the URL parser strips tabs and new lines,
  // so `/\t/evil.com` would become `//evil.com` (another site) once assigned to location.
  if (!next || /[\u0000-\u0020\u007f]/.test(next)) return '/';
  if (!next.startsWith('/') || next.includes('//') || next.includes('\\') || next === '/api' || next.startsWith('/api/')) return '/';
  return next;
}

/** What the sign-in page does on arrival: no password means you are already in; a live session goes on to `next`. */
export function loginStart(ok: boolean, s: { passwordSet: boolean; authed: boolean } | null): 'open' | 'signedIn' | 'form' {
  if (!ok || !s) return 'form';
  if (!s.passwordSet) return 'open';
  return s.authed ? 'signedIn' : 'form';
}

/** Before the browser URL is read, Next's pathname already names the exported page ('/login'). */
export function isLoginPage(route: Route | null, pathname: string): boolean {
  return route ? route.kind === 'login' : pathname === '/login';
}
