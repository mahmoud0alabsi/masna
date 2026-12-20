// A task's timeline: its ledger events and agent runs turned into plain steps, each placed on one of
// the pipeline stages and credited to whoever did it. The challenger's work goes on Challenge, and
// everything after the first round of PR comments goes on Fix PR comments. Pure, so it is tested without a database.

import type { LedgerEvent } from '../ledger.ts';
import type { AgentRole, AgentRun, Task, TaskState } from '../tasks/types.ts';
import type { HistoryStep, StageId } from './types.ts';
import { debateSummary } from '../tasks/debate.ts';
import { eventText } from './views.ts';

/** The stage a task state belongs to. */
const STAGE_OF_STATE: Record<TaskState, StageId> = {
  new: 'plan', planning: 'plan', plan_review: 'plan', approved: 'build', building: 'build', reviewing: 'review', fixing: 'review',
  pr_open: 'pr', done: 'merge', cancelled: 'request', stuck: 'plan',
};
const STAGE_OF_ROLE: Record<AgentRole, StageId> = { plan: 'plan', build: 'build', review: 'review', challenge: 'challenge', fix: 'review', test: 'build', install: 'build', ci: 'local-ci', visual: 'build' };
const ROLE_WORD: Record<AgentRole, string> = { plan: 'Plan', build: 'Build', review: 'Review', challenge: 'Challenger', fix: 'Fix', test: 'Test', install: 'Install', ci: 'Local CI', visual: 'Visual check' };
const RUNNERS: Record<string, string> = { claude: 'Claude Code', 'claude-code': 'Claude Code', codex: 'Codex' };

const stageOf = (s: unknown, fallback: StageId): StageId => (typeof s === 'string' && s in STAGE_OF_STATE ? STAGE_OF_STATE[s as TaskState] : fallback);
const safeHttp = (u: string | null) => (u && /^https?:\/\//i.test(u) ? u : null);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function took(from: string, to: string): string {
  const s = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** A person from a payload's `by`: "You" for the viewer, GitHub for merges, else their name. */
function person(by: unknown, viewer: string | null): string {
  if (by === 'github') return 'GitHub';
  if (typeof by !== 'string' || !by) return 'Factory';
  return viewer && by === viewer ? 'You' : by;
}

function fromEvent(task: Task, e: LedgerEvent, prev: StageId, viewer: string | null): HistoryStep | null {
  const pl = (e.payload ?? {}) as Record<string, unknown>;
  const step = (stage: StageId, text: string, o: Partial<HistoryStep> = {}): HistoryStep => ({ at: e.ts, stage, kind: 'done', actor: 'Factory', text, links: [], ...o });
  const pr = typeof pl.pr === 'number' ? pl.pr : task.prNumber;
  const prLink = pr ? [{ label: `PR #${pr}`, href: `/p/${encodeURIComponent(task.project)}/prs/${pr}` }] : [];
  switch (e.type) {
    case 'task.created': {
      if (task.source === 'pr') return step('request', `Your PR #${task.prNumber ?? '?'} came in for review`, { actor: 'GitHub', links: prLink });
      const linear = task.source === 'linear' || pl.source === 'linear';
      const url = safeHttp(task.linearUrl);
      return step('request', `Request received from ${linear && task.linearKey ? task.linearKey : 'the dashboard'}`, {
        actor: linear ? 'Linear' : 'Factory',
        links: linear && task.linearKey && url ? [{ label: task.linearKey, href: url }] : [],
      });
    }
    case 'task.planning':
      return step('plan', 'Planning started', { kind: 'info' });
    case 'task.planned':
      return step('plan', `Plan written, touching ${plural(Number(pl.files ?? 0), 'file')}`, { links: [{ label: 'Show plan', href: '#plan' }] });
    case 'task.revise_requested':
      return step('approve', 'Changes asked for on the plan', { kind: 'info', actor: person(pl.by, viewer) });
    case 'task.approved':
      return step('approve', 'Plan approved', { actor: person(pl.by, viewer) });
    case 'task.building':
      return step('build', 'Building started', { kind: 'info' });
    case 'task.built':
      return step('build', `Built, changing ${plural(Number(pl.files ?? 0), 'file')}`);
    case 'task.adopted':
      return step('build', 'Picked up work already pushed to the branch', { kind: 'info' });
    case 'task.review_blocked':
      return step('review', `Reviewer found ${plural(Number(pl.blocking ?? 0), 'blocking issue')}`, {
        kind: 'info', actor: 'Reviewer', links: [{ label: 'See findings', href: '#findings' }],
      });
    case 'task.pr_comments': {
      const who = Array.isArray(pl.authors) ? (pl.authors as unknown[]).map((a) => `@${String(a)}`).join(', ') : 'a reviewer';
      return step('pr-fixes', `Working on ${plural(Number(pl.comments ?? 0), 'review comment')} from ${who}`, { kind: 'info', actor: 'GitHub', links: prLink });
    }
    case 'task.pr_reviewed':
      return step('review', `Reviewed commit ${String(pl.head ?? '').slice(0, 7)}: ${plural(Number(pl.findings ?? 0), 'finding')}, ${Number(pl.blocking ?? 0)} at the blocking line. Comment updated on the PR.`, {
        actor: 'Reviewer', links: [...prLink, { label: 'See findings', href: '#findings' }],
      });
    case 'task.debated': {
      const n = (k: string) => Number(pl[k] ?? 0);
      const counts = { agreed: n('agreed'), downgraded: n('downgraded'), contested: n('contested'), withdrawn: n('withdrawn'), added: n('added') };
      return step('challenge', debateSummary(RUNNERS[String(pl.challenger)] ?? 'the challenger', counts), { actor: 'Challenger' });
    }
    case 'task.fixed':
      return step('review', `Fix round ${Number(pl.round ?? 0)} done`);
    case 'task.local_ci':
      // The run itself is on the timeline; the event only adds why it did not run.
      return pl.note ? step('local-ci', `Local CI did not run: ${String(pl.note)}`, { kind: 'info' }) : null;
    case 'task.ci_failed': {
      const checks = Array.isArray(pl.checks) ? (pl.checks as unknown[]).map(String).join(', ') : 'CI';
      return step('ci-fixes', `CI failed on GitHub (${checks}): fix round ${Number(pl.round ?? 0)} of ${Number(pl.of ?? 0)}`, { kind: 'info', actor: 'GitHub', links: prLink });
    }
    case 'task.ci_fixed':
      return step('ci-fixes', `CI fix round ${Number(pl.round ?? 0)} pushed, commit ${String(pl.head ?? '').slice(0, 7)}`, { links: prLink });
    case 'task.ci_green':
      return step('ci-fixes', 'CI passes again', { actor: 'GitHub', links: prLink });
    case 'task.pr_opened':
      return step('pr', `Pull request #${pr} opened`, { links: prLink });
    case 'task.pr_after_cancel':
      return step('pr', `Pull request #${pr} opened just as the task was cancelled`, { kind: 'info', links: prLink });
    case 'task.done':
      return pl.by === 'github'
        ? step('merge', 'Merged', { actor: 'GitHub', links: prLink })
        : step('merge', 'Marked done', { actor: person(pl.by, viewer) });
    case 'task.cancelled':
      return step(prev, 'Cancelled', { kind: 'info', actor: person(pl.by, viewer) });
    case 'task.stuck':
      return step(stageOf(pl.from, pl.reason === 'fix limit' ? 'review' : prev), `Stuck: ${String(pl.reason ?? 'unknown reason')}`, { kind: 'stuck' });
    case 'task.step_failed':
      return step(stageOf(pl.state, prev), `Attempt ${Number(pl.attempt ?? 0)} failed: ${String(pl.error ?? 'unknown error')}. Trying again.`, { kind: 'info' });
    case 'task.retried':
      return step(stageOf(pl.resume, prev), 'Retried', { kind: 'info', actor: person(pl.by, viewer) });
    default:
      return step(prev, eventText(e), { kind: 'info' });
  }
}

/** What a run's step says: [running, finished, failed]; the factory's own test and install runs read as results. */
function runWords(role: AgentRole, t: string): [string, string, string] {
  if (role === 'test') return ['Tests running', `Tests passed in ${t}`, `Tests failed after ${t}`];
  if (role === 'ci') return ['Running your CI locally', `Local CI passed in ${t}`, `Local CI failed after ${t}`];
  if (role === 'visual') return ['Opening the changed screens', `Visual check passed in ${t}`, `Visual check found something cut off or sticking out, after ${t}`];
  if (role === 'install') return ['Installing dependencies', `Dependencies installed in ${t}`, `Installing dependencies failed after ${t}`];
  const word = `${ROLE_WORD[role] ?? role} agent`;
  return [`${word} running`, `${word} finished in ${t}`, `${word} failed after ${t}`];
}

function fromRun(r: AgentRun): HistoryStep {
  const own = r.role === 'test' || r.role === 'install' || r.role === 'ci' || r.role === 'visual';
  const actor = r.role === 'review' ? 'Reviewer' : r.role === 'challenge' ? 'Challenger' : own ? 'Factory' : (RUNNERS[r.runner] ?? r.runner);
  const stage = STAGE_OF_ROLE[r.role] ?? 'build';
  const log = r.transcriptPath ? { logPath: r.transcriptPath } : {};
  const [running, finished, failed] = runWords(r.role, r.endedAt ? took(r.startedAt, r.endedAt) : '');
  if (!r.endedAt) return { at: r.startedAt, stage, kind: 'now', actor, text: running, links: [], ...log };
  if (r.role === 'visual' && r.exitCode === 2) return { at: r.endedAt, stage, kind: 'info', actor, text: `Visual check ${r.summary}`, links: [] };
  return { at: r.endedAt, stage, kind: r.ok ? 'done' : 'info', actor, text: r.ok ? finished : failed, links: [], ...log };
}

/** What the task is waiting on right now, as a step on top of the timeline. */
function current(task: Task, runs: AgentRun[]): HistoryStep | null {
  const s = (stage: StageId, kind: HistoryStep['kind'], text: string): HistoryStep => ({ at: task.updatedAt, stage, kind, actor: 'Factory', text, links: [] });
  switch (task.state) {
    case 'new':
      return s('request', 'now', 'Waiting to start');
    case 'planning':
      return s('plan', 'now', 'Planning');
    case 'plan_review':
      return s('approve', 'needs', 'Waiting for a person to approve the plan');
    case 'approved':
    case 'building':
      return s('build', 'now', 'Building');
    case 'reviewing':
      if (runs.some((r) => r.taskId === task.id && r.role === 'ci' && !r.endedAt)) return s('local-ci', 'now', 'Running your CI locally');
      if (runs.some((r) => r.taskId === task.id && r.role === 'visual' && !r.endedAt)) return s('review', 'now', 'Opening the changed screens');
      return runs.some((r) => r.taskId === task.id && r.role === 'challenge' && !r.endedAt) ? s('challenge', 'now', 'Challenging the review') : s('review', 'now', 'Reviewing');
    case 'fixing':
      if (task.findings?.some((f) => f.ci)) return s('ci-fixes', 'now', 'Fixing the failing CI');
      return s('review', 'now', `Fixing, round ${task.fixRounds + 1} of ${task.fixGrant}`);
    case 'pr_open':
      return s('pr', 'now', 'Waiting for the pull request to merge');
    default:
      return null;
  }
}

/** The task's timeline, newest first. */
export function buildHistory(task: Task, events: LedgerEvent[], runs: AgentRun[], viewer: string | null): HistoryStep[] {
  const mine = events.filter((e) => e.payload?.task === task.id).sort((a, b) => a.seq - b.seq);
  const steps: HistoryStep[] = [];
  let prev: StageId = 'request';
  for (const e of mine) {
    const s = fromEvent(task, e, prev, viewer);
    if (s) {
      steps.push(s);
      prev = s.stage;
    }
  }
  steps.push(...runs.filter((r) => r.taskId === task.id).map(fromRun));
  steps.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const now = current(task, runs);
  const all = now ? [now, ...steps] : steps;
  // Once PR comments came in, the fixing, testing, reviewing and challenging that follow are that round's work.
  const comments = mine.find((e) => e.type === 'task.pr_comments');
  if (!comments) return all;
  const from = Date.parse(comments.ts);
  const AFTER_PR = new Set<StageId>(['build', 'local-ci', 'review', 'challenge']);
  return all.map((s) => (AFTER_PR.has(s.stage) && Date.parse(s.at) > from ? { ...s, stage: 'pr-fixes' } : s));
}
