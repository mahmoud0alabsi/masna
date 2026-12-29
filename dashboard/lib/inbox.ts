// The Inbox: everything that waits for you, what the agents are doing, and what finished lately,
// each as one row. Pure: the page fetches the lists and this turns them into rows, so every rule
// about who waits on whom is unit-tested.

import type { CanvasItem, OrchestrationView, PrRow, ReasonItem, TaskRow } from '@api/types.ts';
import { whyItWaits } from './reasons.ts';
import { prHref, taskHref } from './route.ts';
import { stepProgress, taskGroup, whereItIs, withinWeek, type Actor } from './tasks.ts';

export type InboxIcon = 'review' | 'plan' | 'stuck' | 'agent' | 'gate' | 'merging' | 'done' | 'cancelled';

export interface InboxRow {
  key: string;
  project: string;
  /** `#17` for a task, `PR #31` for a pull request no task opened. */
  ref: string;
  title: string;
  href: string;
  /** What is asked or what is happening, in the actor's colour. */
  kicker: string;
  actor: Actor;
  icon: InboxIcon;
  /** When it last changed. */
  at: string;
  /** Since when an agent has been on it, when one is running now. */
  runningSince?: string;
  /** Why it waits, or what the agent is: one short line, when the lists say. */
  reason?: string;
  /** The task behind the row; absent for a pull request no task opened. */
  task?: number;
  /** That task's number in its project: what the row shows, links to and is selected by. */
  num?: number;
  /** One boxed fact: "Plan touches 9 files", "Step 4 of 9". */
  chip?: string;
  /** How big its pull request is: "25 files". */
  size?: string;
  /** Of its pull request's lines, how many are to read and how many tests written first cover. */
  read?: { lines: number; covered: number; total: number };
  /** The agent run going on now, when it can be watched. */
  liveRun?: number;
  /** The gate's risk tier of its pull request, when it has one that was judged. */
  risk?: string;
}

export interface Inbox {
  needs: InboxRow[];
  working: InboxRow[];
  done: InboxRow[];
  /** Cancelled in the last 7 days: kept so they can be found again, folded away in the list. */
  cancelled: InboxRow[];
}

/** One project's lists, as the API returns them. */
export interface InboxSource {
  project: string;
  tasks: TaskRow[];
  view: Pick<OrchestrationView, 'items' | 'agents'>;
  /** Every pull request the gate judged here; absent when that list could not be read. */
  prs?: PrRow[];
}

/** The pull requests the engine marked as waiting for a person. The Tasks page groups by the same set. */
export function waitingPrs(items: Pick<CanvasItem, 'kind' | 'signal' | 'pr'>[]): Set<number> {
  const out = new Set<number>();
  for (const i of items) if (i.kind === 'pr' && i.signal === 'needs_person' && i.pr !== undefined) out.add(i.pr);
  return out;
}

const ROLE_WORDS: Record<string, string> = {
  plan: 'Planning agent', tests: 'Test writer', build: 'Coding agent', review: 'Review agent', challenge: 'Second reviewer', fix: 'Fixing agent',
  test: 'Running the tests', install: 'Installing', ci: 'Running your CI', visual: 'Checking the pages', learn: 'Writing down what it learned',
};

const newest = (a: InboxRow, b: InboxRow) => b.at.localeCompare(a.at);
const sizeOf = (t: Pick<TaskRow, 'changes' | 'read'> | undefined): { size?: string; read?: InboxRow['read'] } =>
  t?.changes ? { size: `${t.changes.files} file${t.changes.files === 1 ? '' : 's'}`, ...(t.read && t.read.total > 0 ? { read: t.read } : {}) } : {};
const stepChip = (t: TaskRow): { chip: string } | object => {
  const at = stepProgress(t);
  return at ? { chip: `Step ${at.n} of ${at.of}` } : {};
};
const live = (t: TaskRow | undefined): { liveRun: number } | object => (t?.liveRun !== undefined ? { liveRun: t.liveRun } : {});
const short = (s: string, max = 140) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const waitsReason = (r: PrRow): string | undefined => {
  const why = whyItWaits(r as { decision: { verdict: string }; reasons: ReasonItem[]; outcome: { state: string } | null });
  return why && why !== '—' ? why : undefined;
};

function projectInbox(src: InboxSource, nowMs: number): Inbox {
  const { project, tasks, view } = src;
  const prRow = new Map((src.prs ?? []).map((r) => [r.decision.prNumber, r]));
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const taskOfPr = new Map<number, TaskRow>();
  for (const t of tasks) if (t.prNumber && !taskOfPr.has(t.prNumber)) taskOfPr.set(t.prNumber, t);
  const waiting = waitingPrs(view.items);
  const risk = (pr: number | null | undefined) => (pr ? prRow.get(pr)?.decision.finalTier : undefined);
  const out: Inbox = { needs: [], working: [], done: [], cancelled: [] };

  // Needs you: one row for each thing the engine marked, so the rows and the count come from the same marks.
  for (const i of view.items) {
    if (i.signal !== 'needs_person') continue;
    if (i.kind === 'task' && i.task !== undefined) {
      const t = taskById.get(i.task);
      const state = t?.state;
      const num = i.num ?? i.task;
      const base = { key: `${project}:${i.id}`, project, task: i.task, num, ref: `#${num}`, title: i.title, href: taskHref(project, num), at: i.updatedAt, risk: risk(t?.prNumber), ...live(t) };
      if (t?.held) {
        out.needs.push({ ...base, kicker: t.held.reason === 'cost limit' ? 'Cost limit reached' : 'Paused', actor: 'you', icon: 'stuck', ...sizeOf(t) });
      } else if (state === 'stuck' || (!t && i.subtitle.startsWith('stuck'))) {
        const why = t?.stuckReason ?? i.subtitle.replace(/^stuck:\s*/, '');
        const rounds = t?.fixRounds ?? 0;
        out.needs.push({ ...base, kicker: rounds > 0 ? `Stuck after ${rounds} fix round${rounds === 1 ? '' : 's'}` : 'Stuck', actor: 'bad', icon: 'stuck', ...sizeOf(t), ...(why ? { reason: short(why) } : {}) });
      } else if (state === 'test_review') {
        out.needs.push({ ...base, kicker: 'Check the tests', actor: 'you', icon: 'plan' });
      } else {
        const n = t?.planFiles?.length ?? 0;
        out.needs.push({ ...base, kicker: 'Approve the plan', actor: 'you', icon: 'plan', ...(n ? { chip: `Plan touches ${n} file${n === 1 ? '' : 's'}` } : {}) });
      }
      continue;
    }
    if (i.pr === undefined) continue;
    const row = prRow.get(i.pr);
    const task = row?.taskId ?? taskOfPr.get(i.pr)?.id ?? null;
    const num = row?.taskNum ?? taskOfPr.get(i.pr)?.num ?? task;
    const base = {
      key: `${project}:${i.id}`, project, ...(task && num ? { task, num } : {}), ref: num ? `#${num}` : `PR #${i.pr}`, title: i.title, href: prHref(project, i.pr, num), at: i.updatedAt, risk: risk(i.pr),
      ...sizeOf(task ? taskById.get(task) : undefined),
    };
    if (i.kind === 'watch') {
      // After a merge Masna could not tell whether main still passes.
      out.needs.push({ ...base, kicker: 'Check main after the merge', actor: 'you', icon: 'review', reason: 'The result of CI on main is unclear' });
    } else if (row?.decision.verdict === 'blocked') {
      out.needs.push({ ...base, kicker: 'CI is failing', actor: 'bad', icon: 'stuck', reason: 'The pull request cannot merge until CI passes' });
    } else {
      const why = row ? waitsReason(row) : undefined;
      out.needs.push({ ...base, kicker: 'Review and merge', actor: 'you', icon: 'review', ...(why ? { reason: short(why) } : {}) });
    }
  }

  // Agents are working: every task on its way that is not in the group above, and pull requests Masna is judging.
  const agentOf = new Map(view.agents.map((a) => [a.task, a]));
  for (const t of tasks) {
    if (taskGroup(t, waiting) !== 'working') continue;
    const w = whereItIs(t, waiting, t.prNumber ? prRow.get(t.prNumber) : undefined);
    const agent = agentOf.get(t.id);
    const merging = Boolean(t.prNumber && prRow.get(t.prNumber)?.approved);
    out.working.push({
      key: `${project}:task:${t.id}`, project, task: t.id, num: t.num ?? t.id, ref: `#${t.num ?? t.id}`, title: t.title, href: taskHref(project, t.num ?? t.id), at: t.updatedAt, risk: risk(t.prNumber),
      kicker: w.label, actor: w.actor, icon: merging ? 'merging' : w.actor === 'agent' ? 'agent' : 'gate', ...(merging ? {} : stepChip(t)), ...live(t),
      ...(agent ? { runningSince: agent.startedAt, reason: ROLE_WORDS[agent.role] ?? `${agent.role} agent` } : w.detail ? { reason: w.detail } : {}),
    });
  }
  for (const i of view.items) {
    if (i.kind !== 'pr' || i.signal !== 'running' || i.pr === undefined || taskOfPr.has(i.pr)) continue;
    out.working.push({
      key: `${project}:${i.id}`, project, ref: `PR #${i.pr}`, title: i.title, href: prHref(project, i.pr), at: i.updatedAt, risk: risk(i.pr),
      kicker: prRow.get(i.pr)?.approved ? 'Merging…' : prRow.get(i.pr)?.decision.verdict === 'pending' ? 'Waiting for CI' : 'Masna is checking it', actor: 'masna', icon: prRow.get(i.pr)?.approved ? 'merging' : 'gate',
    });
  }

  // Finished in the last 7 days: tasks, and merged pull requests no task opened.
  for (const t of tasks) {
    if (t.state !== 'done' || !withinWeek(t.updatedAt, nowMs)) continue;
    const w = whereItIs(t, waiting);
    out.done.push({ key: `${project}:task:${t.id}`, project, task: t.id, num: t.num ?? t.id, ref: `#${t.num ?? t.id}`, title: t.title, href: taskHref(project, t.num ?? t.id), at: t.updatedAt, risk: risk(t.prNumber), kicker: w.label, actor: w.actor, icon: 'done', ...sizeOf(t) });
  }
  for (const t of tasks) {
    if (t.state !== 'cancelled' || !withinWeek(t.updatedAt, nowMs)) continue;
    out.cancelled.push({ key: `${project}:task:${t.id}`, project, task: t.id, num: t.num ?? t.id, ref: `#${t.num ?? t.id}`, title: t.title, href: taskHref(project, t.num ?? t.id), at: t.updatedAt, risk: risk(t.prNumber), kicker: 'Cancelled', actor: 'off', icon: 'cancelled' });
  }
  for (const r of src.prs ?? []) {
    const at = r.outcome?.state === 'merged' ? r.outcome.mergedAt : undefined;
    if (!at || !withinWeek(at, nowMs) || r.taskId !== null || taskOfPr.has(r.decision.prNumber)) continue;
    const n = r.decision.prNumber;
    out.done.push({ key: `${project}:pr:${n}`, project, ref: `PR #${n}`, title: r.decision.title || `PR #${n}`, href: prHref(project, n), at, risk: r.decision.finalTier, kicker: 'Merged', actor: 'ok', icon: 'done' });
  }
  return out;
}

/** The groups across the given projects, each newest first. */
export function inboxOf(sources: InboxSource[], nowMs: number): Inbox {
  const out: Inbox = { needs: [], working: [], done: [], cancelled: [] };
  for (const s of sources) {
    const one = projectInbox(s, nowMs);
    out.needs.push(...one.needs);
    out.working.push(...one.working);
    out.done.push(...one.done);
    out.cancelled.push(...one.cancelled);
  }
  out.needs.sort(newest);
  out.working.sort(newest);
  out.done.sort(newest);
  out.cancelled.sort(newest);
  return out;
}

/** Every row in the order the list shows them: what J and K walk through. The cancelled ones are not among them. */
export function inboxOrder(inbox: Inbox): InboxRow[] {
  return [...inbox.needs, ...inbox.working, ...inbox.done];
}

/**
 * The task the Inbox opens beside the list: the one the address names, else the first thing that
 * needs you, else the first the agents are on, else the newest finished one. Rows without a task
 * (a pull request nobody wrote a task for) have their own page and are skipped. Null when there is none.
 */
export function inboxOpens(inbox: Inbox, asked?: number | null): number | null {
  if (asked && asked > 0) return asked;
  return inboxOrder(inbox).find((r) => r.task !== undefined)?.num ?? null;
}
