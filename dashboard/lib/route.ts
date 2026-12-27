// Every page of the app, parsed from the browser path. Pages read their ids from
// here, never from Next's params: dynamic routes are exported once with a `_` placeholder.

export type ProjectTab = 'inbox' | 'workflow' | 'prs' | 'tasks' | 'activity' | 'settings' | 'spend' | 'ledger' | 'rules';

export type Route =
  | { kind: 'home' }
  | { kind: 'login' }
  | { kind: 'ledger' }
  | { kind: 'factory' }
  | { kind: 'queue' }
  | { kind: 'getStarted' }
  | { kind: 'tasks'; project?: string }
  | { kind: 'newTask'; project?: string }
  // `old` marks an address from before the Inbox: the bare project address, or /pipeline.
  | { kind: 'project'; project: string; tab: ProjectTab; old?: 'root' | 'pipeline' }
  // With no project: Insights for every project, at /insights.
  | { kind: 'insights'; project?: string }
  | { kind: 'pr'; project: string; pr: number }
  | { kind: 'task'; project: string; task: number }
  | { kind: 'notFound' };

const TABS: ProjectTab[] = ['inbox', 'workflow', 'prs', 'tasks', 'activity', 'settings', 'spend', 'ledger', 'rules'];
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
  if (a === 'get-started' && !b) return { kind: 'getStarted' };
  if (a === 'insights' && !b) return { kind: 'insights' };
  if (a === 'tasks') {
    if (!b) return { kind: 'tasks' };
    if (b === 'new' && !c) return { kind: 'newTask' };
    return NOT_FOUND;
  }
  if (a !== 'p' || !b) return NOT_FOUND;
  const project = b;
  if (!c) return { kind: 'project', project, tab: 'inbox', old: 'root' };
  if (c === 'pipeline' && !d) return { kind: 'project', project, tab: 'workflow', old: 'pipeline' };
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

/** Insights for every project. `project` opens it filtered to one; the last 7 days are named, the month is not. */
export const ALL_INSIGHTS = '/insights';
export function allInsightsHref(opts: { project?: string | null; period?: string | null } = {}): string {
  const q = new URLSearchParams();
  if (opts.project) q.set('project', opts.project);
  if (opts.period === 'week') q.set('period', 'week');
  const s = q.toString();
  return `${ALL_INSIGHTS}${s ? `?${s}` : ''}`;
}

/**
 * A project's Insights page shows that project only. An address from when it could also show every
 * project (`?scope=all`) goes to the page that does now, keeping the period; anything else stays
 * (null), and a stray `?project=` there is not read.
 */
export function insightsMovedTo(search = ''): string | null {
  const q = new URLSearchParams(search);
  return q.get('scope') === 'all' ? allInsightsHref({ period: q.get('period') }) : null;
}

const base = (project: string) => `/p/${encodeURIComponent(project)}`;

/** The Inbox: one project's, or every project's (the home page) when none is named. */
export function inboxHref(project?: string | null): string {
  return project ? `${base(project)}/inbox` : '/';
}

/** A project's Rules page, open on the policy or on MASNA.md. */
export function rulesPageHref(project: string, file?: 'rules'): string {
  return `/p/${encodeURIComponent(project)}/rules${file ? `?file=${file}` : ''}`;
}

export function workflowHref(project: string): string {
  return `${base(project)}/workflow`;
}

export function tasksHref(project: string): string {
  return `${base(project)}/tasks`;
}

export function taskHref(project: string, task: number): string {
  return `${base(project)}/tasks/${task}`;
}

/** The list of pull requests, for the ones no task opened. */
export function prsHref(project: string): string {
  return `${base(project)}/prs`;
}

/**
 * Where a pull request opens: its task's page when a task opened it (the task page shows the pull
 * request in full), else the pull request's own page.
 */
export function prHref(project: string, pr: number, taskId?: number | null): string {
  return taskId ? taskHref(project, taskId) : `${base(project)}/prs/${pr}`;
}

/** Asks for the pull request's own page even when a task opened it (the gate's earlier decisions are only there). */
export function prPageHref(project: string, pr: number): string {
  return `${base(project)}/prs/${pr}?view=pr`;
}

/**
 * A pull request page that belongs to a task goes to the task's page; null means stay, which is
 * also what `?view=pr` asks for. The #hash comes along (#files and the like name a tab there); the
 * query does not, since the pull request page's own filters mean nothing on a task.
 */
export function prMovedTo(project: string, taskId: number | null | undefined, search = '', hash = ''): string | null {
  if (!taskId || new URLSearchParams(search).get('view') === 'pr') return null;
  return `${taskHref(project, taskId)}${hash}`;
}

/** The setup steps: where `/` sends a first run, and reachable afterwards from Settings. */
export const GET_STARTED = '/get-started';

/** Settings for every project on this computer, and its Queue section (the old Queue page). */
export const COMPUTER_SETTINGS = '/settings';
export const QUEUE_SECTION = 'queue';

/**
 * Pages that moved: a project's Spend, Activity and Ledger are tabs of Insights, the Queue is a
 * section of this computer's settings, the bare project address opens the Inbox (it was the
 * Workflow page, which now lives at /workflow, as does the older /pipeline). Returns where an old address goes now, or null for a page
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
  if (route.old) {
    // An old Workflow link that names a step (?step=gate, ?edit=1, or #gate from the Pipeline days) still opens it.
    const toWorkflow = route.old === 'pipeline' || q.has('step') || q.has('edit') || hash.length > 1;
    const s = q.toString();
    return `${toWorkflow ? workflowHref(route.project) : inboxHref(route.project)}${s ? `?${s}` : ''}${hash}`;
  }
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

/**
 * What the sign-in page does on arrival: a live session goes on to `next`. Without one, a Masna with a
 * password shows the form, and one without (`signIn: 'link'`) says how to get the link.
 */
export function loginStart(ok: boolean, s: { passwordSet: boolean; authed: boolean } | null, signIn?: string): 'open' | 'signedIn' | 'form' | 'link' {
  if (!ok || !s) return signIn === 'link' ? 'link' : 'form';
  if (s.authed) return 'signedIn';
  return s.passwordSet ? 'form' : 'open';
}

/** Before the browser URL is read, Next's pathname already names the exported page ('/login'). */
export function isLoginPage(route: Route | null, pathname: string): boolean {
  return route ? route.kind === 'login' : pathname === '/login';
}
