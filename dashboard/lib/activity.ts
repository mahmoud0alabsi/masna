// The Activity page: the project's ledger events as plain sentences, each with who did it,
// grouped by day. Pure, so the wording is tested without a browser.

import type { LedgerView } from '@api/types.ts';

type LedgerEvent = LedgerView['events'][number];

export type Who = 'you' | 'agent' | 'factory' | 'source';
export type ActivityKind = 'tasks' | 'prs' | 'settings';
/** A sentence: plain text, with the important bits in bold. */
export type Part = string | { b: string };

export interface ActivityItem {
  id: string;
  ts: string;
  who: Who;
  kind: ActivityKind | 'other';
  parts: Part[];
  link?: { href: string; label: string };
  /** Done and good news (a task finished, a merge stayed green). */
  good?: boolean;
}

/** Bookkeeping that would only repeat a neighbouring line. */
const HIDDEN = new Set(['report.posted', 'revert.watching', 'task.planning', 'task.building', 'task.synced', 'task.linked']);

const VERDICT: Record<string, string> = {
  needs_human: 'needs you',
  would_auto_merge: 'can merge on its own',
  blocked: 'blocked',
  pending: 'waiting for CI',
  not_ready: 'a draft',
};

/** Settings fields in the words the Settings page uses. */
const FIELD: Record<string, string> = {
  mode: 'the gate mode',
  advisoryChannel: 'where verdicts are posted',
  tokenEnv: 'the read token',
  writeTokenEnv: 'the write token',
  pushTokenEnv: 'the push token',
  pipeline: 'the task pipeline',
  allowUnprotectedBranch: 'branch protection',
  prs: 'whose PRs are judged',
  agent: 'the agent settings',
  enforce: 'the auto-merge settings',
  linear: 'the Linear settings',
  board: 'the GitHub board settings',
};
const fieldList = (f: unknown): string => {
  const names = Array.isArray(f) ? f.map((x) => FIELD[String(x)] ?? String(x)) : [];
  if (!names.length) return 'the settings';
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
};

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const prList = (prs: number[]) => {
  const shown = prs.slice(0, 3).map((n) => `#${n}`);
  return prs.length > 3 ? `${shown.join(', ')} and ${prs.length - 3} more` : shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0];
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type P = Record<string, any>;

function describe(e: LedgerEvent, base: string, me: string | null): Omit<ActivityItem, 'id' | 'ts'> | null {
  const p: P = (e.payload as P) ?? {};
  const person = (by: unknown) => (typeof by === 'string' && by && by !== me ? by : 'You');
  const task = (n: unknown) => ({ href: `${base}/tasks/${n}`, label: `Task #${n}` });
  const pr = (n: unknown) => ({ href: `${base}/prs/${n}`, label: `PR #${n}` });
  const settings = { href: `${base}/settings`, label: 'Settings' };
  const t = p.task ?? p.taskId;
  switch (e.type) {
    case 'config.workers_changed':
      return { who: 'you', kind: 'settings', parts: [`${person(p.by)} set workers to `, { b: `${plural(p.jobs, 'job')} and ${plural(p.agents, 'agent')}` }, ' at once'], link: { href: '/settings', label: 'Factory settings' } };
    case 'config.changed':
      return { who: 'you', kind: 'settings', parts: [`${person(p.by)} changed `, { b: fieldList(p.fields) }], link: settings };
    case 'github_app.created':
      return { who: 'factory', kind: 'settings', parts: ['GitHub app connected as ', { b: String(p.app ?? 'an app') }] };
    case 'enforce.kill_on':
      return { who: 'you', kind: 'settings', parts: [`${person(p.by)} `, { b: 'stopped auto-merging' }, p.scope === 'global' ? ' in every project' : ''], link: settings };
    case 'enforce.kill_off':
      return { who: 'you', kind: 'settings', parts: [`${person(p.by)} `, { b: 'resumed auto-merging' }], link: settings };
    case 'enforce.tier_on':
      return { who: 'you', kind: 'settings', parts: [`${person(p.by)} switched auto-merge on for `, { b: `${p.tier} risk` }, p.forced ? ' before it graduated' : ''], link: settings };
    case 'enforce.tier_off':
      return { who: 'you', kind: 'settings', parts: [`${person(p.by)} sent `, { b: `${p.tier} risk` }, ' back to a person'], link: settings };
    case 'enforce.drop_back':
      return { who: 'factory', kind: 'settings', parts: [{ b: `${p.tier} risk` }, ` went back to needing a person after PR #${p.pr}`], link: settings };
    case 'gate.decision':
      return { who: 'factory', kind: 'prs', parts: ['The gate judged ', { b: `PR #${p.pr}` }, `: ${VERDICT[p.verdict] ?? String(p.verdict ?? '').replaceAll('_', ' ')} (${p.final_tier} risk)`], link: pr(p.pr) };
    case 'enforce.approved':
      return { who: 'you', kind: 'prs', parts: [`${person(p.by)} approved `, { b: `PR #${p.pr}` }, ' to merge'], link: pr(p.pr) };
    case 'enforce.merged':
      return p.approved_by
        ? { who: 'factory', kind: 'prs', parts: [{ b: `PR #${p.pr}` }, ` merged, approved by ${person(p.approved_by) === 'You' ? 'you' : p.approved_by}`], link: pr(p.pr), good: true }
        : { who: 'factory', kind: 'prs', parts: ['The factory merged ', { b: `PR #${p.pr}` }, p.auto ? ' on its own' : ''], link: pr(p.pr), good: true };
    case 'enforce.merge_refused':
      return { who: 'factory', kind: 'prs', parts: ['GitHub refused to merge ', { b: `PR #${p.pr}` }, p.message ? `: ${p.message}` : ''], link: pr(p.pr) };
    case 'pr.outcome':
      return { who: 'source', kind: 'prs', parts: [{ b: `PR #${p.prNumber}` }, ` was ${p.state}${p.reverted ? ' and then reverted' : ''}`], link: pr(p.prNumber) };
    case 'revert.clean':
      return { who: 'factory', kind: 'prs', parts: ['Main stayed green after ', { b: `PR #${p.pr}` }, ' merged'], link: pr(p.pr), good: true };
    case 'task.created':
      return { who: p.source === 'dashboard' ? 'you' : 'source', kind: 'tasks', parts: [{ b: `Task #${t}${p.title ? ` “${p.title}”` : ''}` }, ` created${p.source && p.source !== 'dashboard' ? ` from ${p.source === 'linear' ? 'Linear' : p.source === 'github' ? 'the GitHub board' : p.source === 'pr' ? 'your pull request' : p.source}${p.linear ? ` (${p.linear})` : ''}` : ''}`], link: task(t) };
    case 'task.planned':
      return { who: 'agent', kind: 'tasks', parts: ['The plan agent wrote a plan for ', { b: `task #${t}` }, p.files ? ` touching ${plural(p.files, 'file')}` : ''], link: task(t) };
    case 'task.approved':
      return { who: 'you', kind: 'tasks', parts: [`${person(p.by ?? p.approved_by)} approved the plan for `, { b: `task #${t}` }], link: task(t) };
    case 'task.revise_requested':
      return { who: 'you', kind: 'tasks', parts: [`${person(p.by)} asked for changes to the plan for `, { b: `task #${t}` }], link: task(t) };
    case 'task.built':
      return { who: 'agent', kind: 'tasks', parts: ['The build agent built ', { b: `task #${t}` }, p.files ? `, changing ${plural(p.files, 'file')}` : ''], link: task(t) };
    case 'task.lenses':
      return { who: 'agent', kind: 'tasks', parts: [{ b: Array.isArray(p.lenses) ? p.lenses.join(', ') : 'Specialists' }, ` also reviewed task #${t}`], link: task(t) };
    case 'task.review_blocked':
      return { who: 'agent', kind: 'tasks', parts: ['The review agent found ', { b: plural(p.blocking ?? 0, 'blocking problem') }, ` in task #${t}`], link: task(t) };
    case 'task.fixed':
      return { who: 'agent', kind: 'tasks', parts: ['The fix agent finished round ', { b: String(p.round ?? 1) }, ` on task #${t}`], link: task(t) };
    case 'task.pr_opened':
      return { who: 'factory', kind: 'tasks', parts: [{ b: `Task #${t}` }, ` opened PR #${p.pr}`], link: pr(p.pr) };
    case 'task.unprotected_push':
      return { who: 'factory', kind: 'tasks', parts: [`Pushed task #${t} to ${p.defaultBranch ?? 'main'} `, { b: 'without branch protection' }], link: task(t) };
    case 'task.done':
      return { who: 'factory', kind: 'tasks', parts: [{ b: `Task #${t} is done` }, p.pr ? `, merged as PR #${p.pr}` : ''], link: task(t), good: true };
    case 'task.retried':
      return { who: 'you', kind: 'tasks', parts: [`${person(p.by)} retried `, { b: `task #${t}` }], link: task(t) };
    case 'task.cancelled':
      return { who: p.by ? 'you' : 'factory', kind: 'tasks', parts: [{ b: `Task #${t}` }, ' was cancelled'], link: task(t) };
    case 'task.stuck':
    case 'task.step_failed':
      return { who: 'factory', kind: 'tasks', parts: [{ b: `Task #${t} is stuck` }, p.reason || p.error ? `: ${String(p.reason ?? p.error).slice(0, 140)}` : ''], link: task(t) };
    default:
      if (HIDDEN.has(e.type)) return null;
      return { who: 'factory', kind: 'other', parts: [e.type.replaceAll(/[._]/g, ' ')] };
  }
}

/**
 * Newest first. Runs of gate decisions next to each other become one line, since the gate often
 * judges every open PR at once.
 */
/** Who did one event, for the ledger's badges. Settings changes without a sentence are a person's. */
export function whoOf(e: LedgerEvent): Who {
  const d = describe(e, '', null);
  if (d) return d.who;
  return /^(config|kill|tier|workers)\./.test(e.type) ? 'you' : 'factory';
}

export function activityItems(events: LedgerEvent[], project: string, me: string | null): ActivityItem[] {
  const base = `/p/${encodeURIComponent(project)}`;
  const out: ActivityItem[] = [];
  let run: LedgerEvent[] = [];
  const flush = () => {
    if (run.length === 1) out.push({ id: `e${run[0].seq}`, ts: run[0].ts, ...describe(run[0], base, me)! });
    else if (run.length > 1) {
      const prs = [...new Set(run.map((e) => Number((e.payload as P).pr)))];
      const waiting = [...new Set(run.filter((e) => (e.payload as P).verdict === 'needs_human').map((e) => Number((e.payload as P).pr)))];
      out.push({
        id: `e${run[0].seq}`,
        ts: run[0].ts,
        who: 'factory',
        kind: 'prs',
        parts: waiting.length
          ? ['The gate judged ', { b: plural(prs.length, 'pull request') }, `; ${waiting.length === prs.length ? (waiting.length === 1 ? 'it waits' : 'all wait') : `${waiting.length} wait`} for you: ${prList(waiting)}`]
          : ['The gate judged ', { b: plural(prs.length, 'pull request') }, `: ${prList(prs)}`],
        link: { href: `${base}/prs`, label: 'Pull requests' },
      });
    }
    run = [];
  };
  for (const e of events) {
    if (e.type === 'gate.decision') {
      if (run.length && dayKey(run[0].ts) !== dayKey(e.ts)) flush();
      run.push(e);
      continue;
    }
    if (HIDDEN.has(e.type)) continue;
    flush();
    const d = describe(e, base, me);
    if (d) out.push({ id: `e${e.seq}`, ts: e.ts, ...d });
  }
  flush();
  return out;
}

export type WhoFilter = 'anyone' | 'you' | 'agents' | 'factory';
export type KindFilter = 'everything' | ActivityKind;

export function filterActivity(items: ActivityItem[], kind: KindFilter, who: WhoFilter): ActivityItem[] {
  return items.filter(
    (i) =>
      (kind === 'everything' || i.kind === kind) &&
      (who === 'anyone' || (who === 'you' ? i.who === 'you' : who === 'agents' ? i.who === 'agent' : i.who === 'factory' || i.who === 'source')),
  );
}

/** The local calendar day, for grouping. */
export function dayKey(ts: string): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** "Today", "Yesterday" or "Saturday 13 December" (with the year when it is not this year). */
export function dayLabel(ts: string, now: number): string {
  const d = new Date(ts);
  const today = new Date(now);
  if (dayKey(ts) === dayKey(today.toISOString())) return 'Today';
  if (dayKey(ts) === dayKey(new Date(now - 86_400_000).toISOString())) return 'Yesterday';
  const opts: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) };
  return d.toLocaleDateString('en-GB', opts).replace(',', '');
}

/** Groups items (already newest first) by day. */
export function byDay<T extends { ts: string }>(items: T[], now: number): { label: string; items: T[] }[] {
  const groups: { key: string; label: string; items: T[] }[] = [];
  for (const i of items) {
    const k = dayKey(i.ts);
    const g = groups.at(-1);
    if (g && g.key === k) g.items.push(i);
    else groups.push({ key: k, label: dayLabel(i.ts, now), items: [i] });
  }
  return groups.map(({ label, items }) => ({ label, items }));
}
