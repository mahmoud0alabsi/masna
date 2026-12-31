// The ⌘K palette's commands: pure, so what a session may do is tested without a browser.
import type { OrchestrationView, ProjectSummary, SessionView, Task } from '@api/types.ts';
import { ALL_INSIGHTS, COMPUTER_SETTINGS, GET_STARTED, inboxHref, insightsHref, prHref, prsHref, QUEUE_SECTION, tasksHref, workflowHref } from './route.ts';
import { taskActions } from './tasks.ts';
import type { ThemeChoice } from './theme.ts';

export type Command = {
  id: string;
  group: 'Jump' | 'Act';
  label: string;
  keywords?: string[];
  href?: string;
  post?: { path: string; body: object };
  theme?: ThemeChoice;
  /** Opens the example project and its tour. */
  tour?: boolean;
  confirm?: string;
};

/** A project's pages as the sidebar names them, then the list of pull requests that Tasks links to. */
const PAGES: [string, (p: string) => string, string[]][] = [
  ['Inbox', inboxHref, ['needs you', 'waiting', 'home']],
  ['Tasks', tasksHref, []],
  ['Workflow', workflowHref, ['pipeline', 'steps']],
  ['Insights', insightsHref, ['spend', 'activity', 'ledger', 'cost']],
  ['Settings', (p) => `/p/${encodeURIComponent(p)}/settings`, []],
  ['Pull requests', prsHref, ['prs', 'gate']],
];

export function buildCommands(ctx: { projects: ProjectSummary[]; session: SessionView; current?: OrchestrationView; tasks?: Task[] }): Command[] {
  const { projects, session, current } = ctx;
  const can = session.can;
  const out: Command[] = [
    { id: 'jump:home', group: 'Jump', label: 'Inbox, all projects', keywords: ['home', 'projects', 'overview', 'needs you'], href: inboxHref() },
    { id: 'jump:insights', group: 'Jump', label: 'Insights, all projects', keywords: ['spend', 'cost', 'merged', 'history', 'numbers'], href: ALL_INSIGHTS },
    { id: 'jump:settings', group: 'Jump', label: 'Settings for this computer', keywords: ['masna', 'github', 'app', 'bot', 'credentials', 'tokens', 'projects'], href: COMPUTER_SETTINGS },
    { id: 'jump:get-started', group: 'Jump', label: 'Get started', keywords: ['setup', 'install', 'doctor', 'steps', 'first task'], href: GET_STARTED },
    { id: 'jump:tour', group: 'Jump', label: 'Take the tour', keywords: ['example', 'introduction', 'demo', 'learn', 'welcome'], tour: true },
    { id: 'jump:queue', group: 'Jump', label: 'Queue and agents on this computer', keywords: ['jobs', 'workers', 'agents', 'running', 'waiting', 'failed'], href: `${COMPUTER_SETTINGS}#${QUEUE_SECTION}` },
    { id: 'jump:ledger', group: 'Jump', label: 'Ledger, all projects', keywords: ['events', 'audit', 'jobs'], href: '/ledger' },
  ];

  for (const p of projects) {
    // A project's name alone opens its home, the Inbox.
    out.push({ id: `jump:p:${p.id}`, group: 'Jump', label: p.id, keywords: [p.repo], href: inboxHref(p.id) });
    for (const [name, href, keywords] of PAGES) out.push({ id: `jump:p:${p.id}:${name.toLowerCase().replace(' ', '-')}`, group: 'Jump', label: `${p.id} · ${name}`, keywords, href: href(p.id) });
  }

  if (current) {
    const base = `/p/${encodeURIComponent(current.project)}`;
    // A pull request a task opened is read on the task's page.
    const taskOfPr = new Map(current.items.filter((i) => i.kind === 'task' && i.pr !== undefined && i.task !== undefined).map((i) => [i.pr!, i.num ?? i.task!]));
    for (const i of current.items) {
      if (i.kind !== 'task' && i.pr !== undefined) {
        out.push({ id: `jump:${i.id}`, group: 'Jump', label: `${current.project} PR #${i.pr} · ${i.title}`, keywords: [String(i.pr)], href: prHref(current.project, i.pr, taskOfPr.get(i.pr)) });
      } else if (i.kind === 'task' && i.task !== undefined) {
        out.push({ id: `jump:${i.id}`, group: 'Jump', label: `task ${i.num ?? i.task} · ${i.title}`, keywords: [String(i.num ?? i.task)], href: `${base}/tasks/${i.num ?? i.task}` });
      }
    }
  }

  // Acting
  if (projects.length > 1) out.push({ id: 'act:poll:*', group: 'Act', label: 'Check all projects now', keywords: ['poll', 'refresh', 'github'], post: { path: '/api/poll', body: {} } });
  for (const p of projects) {
    out.push({ id: `act:poll:${p.id}`, group: 'Act', label: `Check ${p.id} now`, keywords: ['poll', 'refresh'], post: { path: '/api/poll', body: { project: p.id } } });
  }
  if (current && can.recheck) {
    for (const i of current.items) {
      if (i.kind === 'pr' && i.pr !== undefined) {
        out.push({
          id: `act:recheck:${i.pr}`,
          group: 'Act',
          label: `Re-check ${current.project} #${i.pr}`,
          keywords: [String(i.pr), 'rejudge'],
          post: { path: `/api/projects/${encodeURIComponent(current.project)}/prs/${i.pr}/recheck`, body: {} },
        });
      }
    }
  }
  for (const t of ctx.tasks ?? []) {
    const href = `/p/${encodeURIComponent(t.project)}/tasks/${t.num ?? t.id}`;
    const acts = taskActions(t, can);
    // Approving binds to the plan a person has read, so the palette only opens the plan.
    if (acts.includes('approve') || acts.includes('revise')) out.push({ id: `act:review:${t.id}`, group: 'Act', label: `Review plan #${t.num ?? t.id}`, keywords: [String(t.num ?? t.id), t.title], href });
    if (acts.includes('retry')) out.push({ id: `act:retry:${t.id}`, group: 'Act', label: `Retry task #${t.num ?? t.id}`, keywords: [String(t.num ?? t.id), t.title], post: { path: `/api/tasks/${t.id}/retry`, body: {} } });
    if (acts.includes('cancel')) {
      out.push({
        id: `act:cancel:${t.id}`,
        group: 'Act',
        label: `Cancel task #${t.num ?? t.id}`,
        keywords: [String(t.num ?? t.id), t.title],
        post: { path: `/api/tasks/${t.id}/cancel`, body: {} },
        confirm: `Cancel task #${t.num ?? t.id}? Masna stops working on it. Any open PR stays open.`,
      });
    }
  }

  const enforcing = projects.filter((p) => p.mode === 'enforce');
  for (const p of enforcing) {
    if (!p.killed && can.killOn) {
      out.push({ id: `act:kill:${p.id}`, group: 'Act', label: `Kill switch on: ${p.id}`, keywords: ['stop', 'auto-merge'], post: { path: '/api/kill', body: { project: p.id, on: true } }, confirm: `Stop auto-merging in ${p.id}? Every PR there then needs a person.` });
    }
    // Only a project's own kill is lifted here; the global one below; MASNA_KILL_SWITCH only by unsetting it.
    if (p.killed && can.killOff && (p.killScope ?? 'project') === 'project') {
      out.push({
        id: `act:resume:${p.id}`,
        group: 'Act',
        label: `Kill switch off: ${p.id}`,
        keywords: ['resume', 'auto-merge'],
        post: { path: '/api/kill', body: { project: p.id, on: false } },
        confirm: `Let switched-on tiers in ${p.id} auto-merge again?`,
      });
    }
    if (can.tiers) {
      for (const tier of ['low', 'medium'] as const) {
        if (p.tiersOn.includes(tier)) continue;
        out.push({
          id: `act:tier:${p.id}:${tier}`,
          group: 'Act',
          label: `Turn ${tier} tier on: ${p.id}`,
          keywords: ['auto-merge', 'graduate'],
          post: { path: `/api/projects/${encodeURIComponent(p.id)}/tier`, body: { tier, on: true } },
          confirm: `Let ${tier}-risk PRs in ${p.id} merge without a person? The first revert sends the tier back.`,
        });
      }
    }
  }
  if (can.killOff && enforcing.some((p) => p.killed && p.killScope === 'global')) {
    out.push({
      id: 'act:resume:*',
      group: 'Act',
      label: 'Kill switch off: all projects',
      keywords: ['resume', 'auto-merge', 'everything'],
      post: { path: '/api/kill', body: { project: '*', on: false } },
      confirm: 'Lift the kill switch for every project? Switched-on tiers auto-merge again.',
    });
  }
  if (can.killOn && enforcing.length) {
    out.push({ id: 'act:kill:*', group: 'Act', label: 'Kill switch on: all projects', keywords: ['stop', 'everything'], post: { path: '/api/kill', body: { project: '*', on: true } }, confirm: 'Stop auto-merging in every project? Every PR then needs a person.' });
  }

  for (const theme of ['dark', 'light', 'system'] as const) out.push({ id: `act:theme:${theme}`, group: 'Act', label: `Theme: ${theme}`, keywords: ['appearance', 'mode'], theme });
  return out;
}
