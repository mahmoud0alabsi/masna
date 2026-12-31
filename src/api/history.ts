// A task's timeline: its ledger events and agent runs turned into plain steps, each placed on one of
// the pipeline stages and credited to whoever did it. The challenger's work goes on Challenge, and
// everything after the first round of PR comments goes on Fix PR comments. An agent run and the event it produced
// (the build and "Built, changing 5 files") are one step. Pure, so it is tested without a database.

import type { Hold } from '../tasks/holds.ts';
import type { Wait } from '../tasks/slots.ts';
import { NOTHING_RAN } from '../proof/receipt.ts';
import { AGENT_NAME } from '../agents/kinds.ts';
import type { LedgerEvent } from '../ledger.ts';
import type { AgentRole, AgentRun, Task, TaskState } from '../tasks/types.ts';
import type { HistoryStep, RunPart, StageId , SpecialistStep } from './types.ts';
import { debateSummary } from '../tasks/debate.ts';
import { eventText } from './views.ts';

/** The stage a task state belongs to. */
const STAGE_OF_STATE: Record<TaskState, StageId> = {
  new: 'plan', planning: 'plan', plan_review: 'plan', approved: 'build', building: 'build', test_review: 'build', reviewing: 'review', fixing: 'review',
  pr_open: 'pr', done: 'merge', cancelled: 'request', stuck: 'plan',
};
const STAGE_OF_ROLE: Record<AgentRole, StageId> = { plan: 'plan', tests: 'build', build: 'build', review: 'review', challenge: 'challenge', fix: 'review', test: 'build', install: 'build', ci: 'local-ci', visual: 'build', learn: 'merge' };
const ROLE_WORD: Record<AgentRole, string> = { plan: 'Plan', tests: 'Tests writer', build: 'Build', review: 'Review', challenge: 'Challenger', fix: 'Fix', test: 'Test', install: 'Install', ci: 'Local CI', visual: 'Visual check', learn: 'Lessons' };
const RUNNERS: Record<string, string> = { claude: 'Claude Code', ...AGENT_NAME };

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
  // Masna is for one developer: a person acting from the dashboard (an email) is you. A GitHub login stays as it is.
  if (by === viewer || by.includes('@')) return 'You';
  return by;
}

/** The first sentence of an agent's summary, plain, for the line under its step. */
export function firstSentence(summary: string | null | undefined): string | undefined {
  const text = String(summary ?? '')
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/^#+ .*$/gm, '')
    .replace(/[*`]/g, '')
    .trim();
  if (!text) return undefined;
  const line = text.split(/\n/)[0].trim();
  const m = line.match(/^(.+?[.!?])(\s|$)/);
  const one = (m ? m[1] : line).trim();
  return one.length > 180 ? `${one.slice(0, 177).trimEnd()}…` : one;
}

/** "55 passed, 1 skipped" from a test run's output, when it says. */
function testCount(summary: string | null | undefined): string | undefined {
  const plain = String(summary ?? '').replace(/\u001b\[[0-9;]*m/g, '');
  const m = plain.match(/Tests\s+(\d+) passed(?:\s*\|\s*(\d+) skipped)?/);
  if (!m) return undefined;
  return m[2] ? `${m[1]} passed, ${m[2]} skipped` : `${m[1]} passed`;
}

function fromEvent(task: Task, e: LedgerEvent, prev: StageId, viewer: string | null): HistoryStep | null {
  const pl = (e.payload ?? {}) as Record<string, unknown>;
  const step = (stage: StageId, text: string, o: Partial<HistoryStep> = {}): HistoryStep => ({ at: e.ts, stage, kind: 'done', actor: 'Factory', text, links: [], ...o });
  const pr = typeof pl.pr === 'number' ? pl.pr : task.prNumber;
  const prLink = pr ? [{ label: `PR #${pr}`, href: `/p/${encodeURIComponent(task.project)}/prs/${pr}` }] : [];
  switch (e.type) {
    case 'task.created': {
      if (task.source === 'pr') return step('request', `Your PR #${task.prNumber ?? '?'} came in for review`, { actor: 'GitHub', links: prLink, part: 'request', fact: `PR #${task.prNumber ?? '?'}` });
      const linear = task.source === 'linear' || pl.source === 'linear';
      const board = task.source === 'github' || pl.source === 'github';
      const url = safeHttp(task.linearUrl);
      if (board) {
        return step('request', `Request received from the GitHub board${task.linearKey ? ` (${task.linearKey})` : ''}`, {
          actor: 'GitHub', part: 'request', fact: task.linearKey ?? 'board card',
          links: url ? [{ label: task.linearKey ?? 'Card', href: url }] : [],
        });
      }
      return step('request', `Request received from ${linear && task.linearKey ? task.linearKey : 'the dashboard'}`, {
        actor: linear ? 'Linear' : 'Factory', part: 'request', fact: linear && task.linearKey ? task.linearKey : 'dashboard',
        links: linear && task.linearKey && url ? [{ label: task.linearKey, href: url }] : [],
      });
    }
    case 'task.planning':
      return step('plan', 'Planning started', { kind: 'info', quiet: true });
    case 'task.linked':
      return step(prev, pl.board ? 'Added to the GitHub board' : 'Linked to Linear', { kind: 'info', quiet: true });
    case 'task.synced':
      return step(prev, pl.from === 'github' ? 'Synced from the GitHub board' : 'Synced from Linear', { kind: 'info', quiet: true });
    case 'task.plan_stale':
    {
      const why = String(pl.reason ?? '').trim();
      return step('plan', 'The request changed', {
        kind: 'info', icon: 'edit', note: `${why ? `${why[0].toUpperCase()}${why.slice(1)}. ` : ''}The plan was set aside and a new one is written.`,
      });
    }
    case 'task.plan_skipped':
      return step('plan', 'Planning is off: straight to the build', { kind: 'info' });
    case 'task.planned':
      return step('plan', `${pl.mode === 'task' ? 'Your task is the plan' : pl.mode === 'off' ? 'No plan written' : 'Plan written'}, touching ${plural(Number(pl.files ?? 0), 'file')}`, { links: [{ label: 'Show plan', href: '#plan' }], part: 'plan', fact: plural(Number(pl.files ?? 0), 'file') });
    case 'task.revise_requested':
      return step('approve', 'Changes asked for on the plan', { kind: 'info', actor: person(pl.by, viewer), icon: 'person' });
    case 'task.approved':
    {
      const by = person(pl.by, viewer);
      return step('approve', 'Plan approved', { actor: by, icon: 'person', part: 'approve', fact: by === 'Factory' ? 'started alone' : `by ${by === 'You' ? 'you' : by}` });
    }
    case 'task.tests_written': {
      const n = Number(pl.files ?? 0) + Number(pl.hidden ?? 0);
      const red = pl.red === 'failed' ? ', failing on the old code as they should' : pl.red === 'passed' ? ', but they already pass' : ', not checked: the tests failed before';
      const open = Array.isArray(pl.open) ? (pl.open as string[]) : [];
      const how = pl.rewritten ? 'Tests rewritten after review,' : 'Tests written first';
      return step('build', `${how} in ${plural(n, 'file')}${red}`, { part: 'build', chip: TESTS_CHIP, ...(open.length ? { note: `Still open after the rewrite: ${open.join('; ')}`.slice(0, 600) } : {}), fact: plural(n, 'file'), ...(pl.red === 'passed' ? { result: 'bad' as const } : {}) });
    }
    case 'task.tests_rewrite': {
      const problems = Array.isArray(pl.problems) ? (pl.problems as string[]) : [];
      const why = pl.by === 'review' ? `the second reviewer found ${plural(problems.length, 'problem')}` : 'they did not pass the checks';
      return step('build', `Sent the tests back to the writer: ${why}`, { kind: 'info', icon: 'retry', note: problems.join('; ').slice(0, 600) });
    }
    case 'task.comment_skipped': {
      const who = Array.isArray(pl.authors) ? (pl.authors as string[]).join(', ') : 'someone else';
      const why = pl.you ? `Masna acts only on comments from ${String(pl.you)} or the repository’s owner` : 'Masna does not know your GitHub username, so it acts only on the repository owner’s comments';
      return step('pr', `Skipped a comment from ${who}: not your account`, { kind: 'info', icon: 'warn', links: prLink, note: `${why}. You can change it in Settings, under General.` });
    }
    case 'task.tests_skipped':
      return step('build', 'No tests written first', { kind: 'info', note: String(pl.reason ?? '') });
    case 'task.tests_waiting':
      return step('build', pl.why === 'not_red' ? 'The new tests already pass: yours to decide' : 'Tests ready for your approval', { kind: 'info', icon: 'person' });
    case 'task.tests_disputed': {
      const d = Array.isArray(pl.disputes) ? (pl.disputes as { test?: string; reason?: string }[]) : [];
      return step('build', 'The agent says a locked test is wrong', { kind: 'info', icon: 'warn', note: d.map((x) => `${x.test}: ${x.reason}`).join('; ').slice(0, 300) });
    }
    case 'task.tests_approved':
      return step('build', 'Tests approved', { actor: person(pl.by, viewer), icon: 'person' });
    case 'task.tests_kept':
      return step('build', 'Tests kept as they are', { actor: person(pl.by, viewer), icon: 'person' });
    case 'task.tests_revise':
      return step('build', 'Changes asked for on the tests', { kind: 'info', actor: person(pl.by, viewer), icon: 'person' });
    case 'task.tests_restored':
      return step('build', 'Locked tests put back', { kind: 'info', icon: 'warn', note: Array.isArray(pl.files) ? (pl.files as unknown[]).join(', ') : '' });
    case 'task.building':
      return step('build', 'Building started', { kind: 'info', quiet: true, starts: 'build' });
    case 'task.built':
      return step('build', `Built, changing ${plural(Number(pl.files ?? 0), 'file')}`, { part: 'build', fact: plural(Number(pl.files ?? 0), 'file') });
    case 'task.adopted':
      return step('build', 'Picked up work already pushed to the branch', { kind: 'info', starts: 'build', part: 'build', fact: 'picked up' });
    case 'task.review_blocked':
      return step('review', `Reviewer found ${plural(Number(pl.blocking ?? 0), 'blocking issue')}`, {
        kind: 'info', actor: 'Reviewer', icon: 'warn', links: [{ label: 'See findings', href: '#findings' }], part: 'review', result: 'bad', fact: `${Number(pl.blocking ?? 0)} blocking`,
      });
    case 'task.pr_comments': {
      const who = Array.isArray(pl.authors) ? (pl.authors as unknown[]).map((a) => `@${String(a)}`).join(', ') : 'a reviewer';
      return step('pr-fixes', `Working on ${plural(Number(pl.comments ?? 0), 'review comment')} from ${who}`, {
        kind: 'info', actor: 'GitHub', links: prLink, icon: 'comment', starts: 'comments',
      });
    }
    case 'task.pr_reviewed':
      return step('review', `Reviewed commit ${String(pl.head ?? '').slice(0, 7)}: ${plural(Number(pl.findings ?? 0), 'finding')}, ${Number(pl.blocking ?? 0)} at the blocking line. Comment updated on the PR.`, {
        actor: 'Reviewer', links: [...prLink, { label: 'See findings', href: '#findings' }], part: 'review', fact: plural(Number(pl.findings ?? 0), 'finding'),
        ...(Number(pl.blocking ?? 0) > 0 ? { result: 'bad' as const, fact: `${Number(pl.blocking)} blocking` } : {}),
      });
    case 'task.lenses': {
      const names = Array.isArray(pl.lenses) ? (pl.lenses as unknown[]).map(String).join(', ') : '';
      // No part: the graph's Review step is the reviewers' runs.
      return step('review', `Also reviewed by ${names}`, { kind: 'info', actor: 'Reviewer' });
    }
    case 'task.probed':
      return step('review', `Ran the reviewers' tests: ${Number(pl.confirmed ?? 0)} confirmed, ${Number(pl.dropped ?? 0)} dropped`, { kind: 'info', actor: 'Reviewer' });
    case 'task.debated': {
      const n = (k: string) => Number(pl[k] ?? 0);
      const counts = { agreed: n('agreed'), downgraded: n('downgraded'), contested: n('contested'), withdrawn: n('withdrawn'), added: n('added') };
      return step('challenge', debateSummary(RUNNERS[String(pl.challenger)] ?? 'the challenger', counts), {
        actor: 'Challenger', part: 'challenge',
        fact: (['agreed', 'downgraded', 'contested', 'withdrawn', 'added'] as const).filter((k) => counts[k]).map((k) => `${counts[k]} ${k}`).slice(0, 2).join(', ') || 'agreed',
      });
    }
    case 'task.fixed':
      return step('review', `Fix round ${Number(pl.round ?? 0)} done`, { chip: 'Fix', part: 'fix', fact: `round ${Number(pl.round ?? 0)}` });
    case 'task.local_ci':
      // The run itself is on the timeline; the event only adds why it did not run.
      return pl.note ? step('local-ci', `Local CI did not run: ${String(pl.note)}`, { kind: 'info', icon: 'warn' }) : null;
    case 'task.ci_failed': {
      const checks = Array.isArray(pl.checks) ? (pl.checks as unknown[]).map(String).join(', ') : 'CI';
      return step('ci-fixes', `CI failed on GitHub (${checks}): fix round ${Number(pl.round ?? 0)} of ${Number(pl.of ?? 0)}`, {
        kind: 'info', actor: 'GitHub', links: prLink, icon: 'ci', starts: 'ci',
      });
    }
    case 'task.ci_fixed':
      return step('ci-fixes', `CI fix round ${Number(pl.round ?? 0)} pushed, commit ${String(pl.head ?? '').slice(0, 7)}`, { links: prLink, chip: 'Fix', part: 'fix', fact: 'pushed' });
    case 'task.step_prepared':
      return step('pr', pl.ready ? `Manual step ${Number(pl.step)} is ready for your approval` : `Manual step ${Number(pl.step)} is yours to do`, { links: prLink });
    case 'task.ci_green':
      return step('ci-fixes', 'CI passes again', { actor: 'GitHub', links: prLink });
    case 'task.pr_opened':
      return step('pr', `Pull request #${pr} opened`, { links: prLink, icon: 'pr', part: 'pr', fact: `#${pr}` });
    case 'task.conflict':
      return step('pr', `PR #${pl.pr ?? pr} conflicts with the default branch`, {
        kind: 'info', icon: 'conflict', starts: 'conflict', note: `Resolving, try ${Number(pl.round ?? 0)} of ${Number(pl.of ?? 0)}`, links: prLink,
      });
    case 'task.conflict_resolved': {
      const n = Array.isArray(pl.files) ? pl.files.length : 0;
      return step('pr', n ? `Default branch merged in, ${plural(n, 'conflicting file')} resolved` : 'Default branch merged in', { chip: 'Fix', part: 'conflicts', fact: n ? plural(n, 'file') : 'merged' });
    }
    case 'task.pr_after_cancel':
      return step('pr', `Pull request #${pr} opened just as the task was cancelled`, { kind: 'info', links: prLink });
    case 'task.done':
      return pl.by === 'github'
        ? step('merge', 'Merged', { actor: 'GitHub', links: prLink, icon: 'merge', part: 'merge' })
        : step('merge', 'Marked done', { actor: person(pl.by, viewer), icon: 'person' });
    case 'task.cancelled':
      return step(prev, 'Cancelled', { kind: 'info', actor: person(pl.by, viewer), icon: 'person' });
    case 'task.stuck':
      return step(stageOf(pl.from, pl.reason === 'fix limit' ? 'review' : prev), `Stuck: ${String(pl.reason ?? 'unknown reason')}`, { kind: 'stuck' });
    case 'task.step_failed':
      return step(stageOf(pl.state, prev), `Attempt ${Number(pl.attempt ?? 0)} failed, trying again`, { kind: 'info', icon: 'retry', note: String(pl.error ?? 'unknown error') });
    case 'task.findings_settled':
      return step('review', 'Nothing left that blocks: you set the findings aside', { kind: 'info', icon: 'person' });
    case 'task.paused':
      return step(prev, pl.reason === 'cost limit' ? `Paused at its cost limit of $${Number(pl.limit ?? 0)}` : 'Paused', { kind: 'info', ...(pl.by ? { actor: person(pl.by, viewer), icon: 'person' as const } : {}) });
    case 'task.resumed':
      return step(prev, 'Resumed', { kind: 'info', actor: person(pl.by, viewer), icon: 'person' });
    case 'task.accepted':
      return step('pr', `Accepted as it is, pull request #${pr} ready`, { actor: person(pl.by, viewer), icon: 'person', links: prLink });
    case 'task.retried': {
      const more = Number(pl.more ?? 0);
      return step(stageOf(pl.resume, prev), more > 0 ? `Allowed ${plural(more, 'more fix round')}` : 'Retried', { kind: 'info', actor: person(pl.by, viewer), icon: 'person' });
    }
    case 'task.fix_requested': {
      const found = Array.isArray(pl.findings) ? (pl.findings as { file?: unknown; message?: unknown }[]) : [];
      return step('review', `Asked the agent to fix ${found.length === 1 ? 'a finding' : plural(found.length, 'finding')}`, {
        kind: 'info', actor: person(pl.by, viewer), icon: 'person', links: prLink,
        note: found.map((f) => `${f.file ? `${String(f.file)}: ` : ''}${String(f.message ?? '')}`).join('\n'),
      });
    }
    case 'task.sent_back':
      return step('review', 'Sent the pull request back with a note', { kind: 'info', actor: person(pl.by, viewer), icon: 'person', links: prLink, note: String(pl.note ?? '') });
    case 'task.hint':
      return step(stageOf(pl.resume, prev), 'Gave the agents a hint', { kind: 'info', actor: person(pl.by, viewer), icon: 'person', note: String(pl.note ?? '') });
    case 'task.note':
      return step(prev, pl.stop ? 'Stopped the agent and redirected it' : 'Sent the agents a note', { kind: 'info', actor: person(pl.by, viewer), icon: 'person', note: String(pl.note ?? '') });
    case 'task.note_missed':
      return step(prev, 'Your note did not reach the agent in that run; the next one gets it', { kind: 'info', icon: 'warn' });
    case 'task.finding_dismissed':
    case 'task.finding_restored': {
      const f = (pl.finding ?? {}) as { file?: unknown; message?: unknown };
      return step(prev, e.type === 'task.finding_dismissed' ? 'Said a finding is not a problem' : 'Brought a finding back', {
        kind: 'info', actor: person(pl.by, viewer), icon: 'person', quiet: true, note: `${f.file ? `${String(f.file)}: ` : ''}${String(f.message ?? '')}`,
      });
    }
    case 'task.unprotected_push':
      return null;
    case 'task.pr_ci_fix_requested':
      return step(prev, `Asked to fix CI on PR #${pl.pr ?? pr}`, { kind: 'info', quiet: true });
    default:
      return step(prev, eventText(e), { kind: 'info' });
  }
}

/** What a run's step says: [running, finished, failed]; the factory's own test and install runs read as results. */
function runWords(role: AgentRole, t: string): [string, string, string] {
  if (role === 'test') return ['Tests running', 'Tests passed', `Tests failed after ${t}`];
  if (role === 'learn') return ['Writing down lessons', `Lessons for later tasks written in ${t}`, `Writing down lessons failed after ${t}`];
  if (role === 'ci') return ['Running your CI locally', 'Local CI passed', `Local CI failed after ${t}`];
  if (role === 'visual') return ['Opening the changed screens', `Visual check passed in ${t}`, `Visual check found something cut off or sticking out, after ${t}`];
  if (role === 'install') return ['Installing dependencies', `Dependencies installed in ${t}`, `Installing dependencies failed after ${t}`];
  const word = `${ROLE_WORD[role] ?? role} agent`;
  if (role === 'review') return [`${word} running`, 'Reviewed', `${word} failed after ${t}`];
  return [`${word} running`, `${word} finished in ${t}`, `${word} failed after ${t}`];
}

/** Older factories recorded local CI (act) as a test run. */
const roleOf = (r: AgentRun): AgentRole => (r.role === 'test' && r.runner === 'act' ? 'ci' : r.role);
/** The test writer's own label, so its time is not read as the build's "last time". */
const TESTS_CHIP = 'Write tests';
const CHIP: Partial<Record<AgentRole, string>> = { tests: TESTS_CHIP, test: 'Tests', ci: 'Local CI', fix: 'Fix', install: 'Build' };

const PART_OF_ROLE: Partial<Record<AgentRole, RunPart>> = {
  plan: 'plan', tests: 'build', build: 'build', test: 'tests', ci: 'local-ci', visual: 'visual', review: 'review', challenge: 'challenge', fix: 'fix',
};

function fromRun(r: AgentRun): HistoryStep {
  const role = roleOf(r);
  const own = role === 'test' || role === 'install' || role === 'ci' || role === 'visual';
  const actor = role === 'review' ? 'Reviewer' : role === 'challenge' ? 'Challenger' : own ? 'Factory' : (RUNNERS[r.runner] ?? r.runner);
  const stage = STAGE_OF_ROLE[role] ?? 'build';
  const name = role === 'test' ? 'Tests' : (ROLE_WORD[role] ?? role);
  const log = { ...(r.transcriptPath ? { logPath: r.transcriptPath } : {}), ...(r.runner in AGENT_NAME ? { runId: r.id } : {}) };
  // Installing is part of getting ready, not a step of its own in the graph.
  const part = PART_OF_ROLE[role];
  const chip = { ...(CHIP[role] ? { chip: CHIP[role] } : {}), ...(part ? { part } : {}) };
  const [running, finished, failed] = runWords(role, r.endedAt ? took(r.startedAt, r.endedAt) : '');
  if (!r.endedAt) return { at: r.startedAt, stage, kind: 'now', actor, text: running, links: [], ...chip, ...log };
  const durationMs = Math.max(0, Date.parse(r.endedAt) - Date.parse(r.startedAt));
  const base = { at: r.endedAt, stage, actor, links: [], durationMs, ...chip, ...log };
  // Cut off: how long it took is not known, so none is shown.
  if (r.stopped) return { at: r.startedAt, stage, actor, links: [], ...chip, ...log, kind: 'info', icon: 'warn', text: `${name} stopped before it finished`, result: 'warn', fact: 'stopped' };
  if (role === 'visual' && r.exitCode === 2) return { ...base, kind: 'info', icon: 'warn', text: `Visual check ${r.summary}`, result: 'warn', fact: 'did not run' };
  // Local CI that could not start still exits 0: it says so in its summary, and must not read as passed.
  const notRun = role === 'ci' && /^Local CI: not run/i.test(String(r.summary ?? '').trim());
  if (notRun) {
    const why = String(r.summary).match(/\((?:it could not run: )?(.+)\)\.?\s*$/s)?.[1];
    return { ...base, kind: 'info', icon: 'warn', text: 'Local CI did not run', result: 'warn', fact: 'did not run', ...(why ? { note: why } : {}) };
  }
  if (role === 'ci' && r.ok) {
    const jobs = [...String(r.summary ?? '').matchAll(/`([^`]+)` passed/g)].map((m) => m[1]);
    if (jobs.length) return { ...base, kind: 'done', text: `Local CI passed: ${jobs.join(', ')}`, fact: 'passed' };
  }
  const summary = String(r.summary ?? '');
  if (role === 'test' && r.ok && summary.startsWith(NOTHING_RAN)) {
    const why = summary.slice(NOTHING_RAN.length).split('\n')[0];
    return { ...base, kind: 'info', icon: 'warn', text: `Tests skipped: ${why}`, result: 'skipped', fact: why };
  }
  const note = role === 'test' ? testCount(r.summary) : role === 'ci' ? undefined : role === 'install' ? undefined : firstSentence(r.summary);
  const quiet = role === 'install' ? { quiet: true as const } : {};
  const fact = !r.ok ? 'failed' : role === 'test' ? (note ?? 'passed').split(',')[0] : role === 'visual' || role === 'ci' || role === 'review' ? 'passed' : undefined;
  return { ...base, ...(fact ? { fact } : {}), ...(r.ok ? {} : { result: 'bad' as const }), kind: r.ok ? 'done' : 'info', ...(r.ok ? {} : { icon: 'warn' as const }), text: r.ok ? finished : failed, ...(note ? { note } : {}), ...quiet };
}

const LENS = /^(\S[^:\n]{0,40}?) reviewer: /;

/** One review: the main reviewer's run, and the specialists that ran straight after it. */
interface ReviewPass { main: AgentRun[]; lenses: Map<string, AgentRun[]> }

/** Splits the runs into review passes; every other run stays by itself. A lens is run again to hear about its tests. */
function passes(runs: AgentRun[]): (AgentRun | ReviewPass)[] {
  const out: (AgentRun | ReviewPass)[] = [];
  let open: ReviewPass | null = null;
  for (const r of runs) {
    if (r.role !== 'review') {
      open = null;
      out.push(r);
      continue;
    }
    const name = String(r.summary ?? '').match(LENS)?.[1];
    // A main reviewer that runs again after failing is a new review.
    const last = open?.main[open.main.length - 1];
    if (!open || (!name && (open.lenses.size > 0 || (last?.endedAt && !last.ok)))) {
      open = { main: [], lenses: new Map() };
      out.push(open);
    }
    if (name) open.lenses.set(name, [...(open.lenses.get(name) ?? []), r]);
    else open.main.push(r);
  }
  return out;
}

const spent = (runs: AgentRun[]) => runs.reduce((n, r) => n + (r.endedAt ? Math.max(0, Date.parse(r.endedAt) - Date.parse(r.startedAt)) : 0), 0);

interface LensSaid { name: string; findings?: number; summary?: string }

function specialist(name: string, runs: AgentRun[], said: LensSaid | undefined): SpecialistStep {
  const running = runs.some((r) => !r.endedAt);
  const failed = runs.some((r) => r.endedAt && !r.ok);
  const note = firstSentence(said?.summary);
  return {
    name,
    ...(runs[0].runner in AGENT_NAME ? { runId: runs[0].id } : {}),
    ...(running ? { running: true as const } : { durationMs: spent(runs) }),
    ...(said?.findings !== undefined ? { findings: said.findings } : {}),
    ...(note ? { note } : {}),
    ...(failed ? { failed: true as const } : {}),
  };
}

/** The event an agent run produced, which the two share one step for: the run lends it who, how long and the log. */
const RESULT_OF: Partial<Record<AgentRole, string[]>> = {
  plan: ['task.planned'], tests: ['task.tests_written'], build: ['task.built'], challenge: ['task.debated'], review: ['task.review_blocked', 'task.pr_reviewed'],
  fix: ['task.fixed', 'task.conflict_resolved', 'task.ci_fixed'],
};
const PAIR_MS = 5_000;

/** What the task is waiting on right now, as a step on top of the timeline. */
function current(task: Task, runs: AgentRun[]): HistoryStep | null {
  const s = (stage: StageId, kind: HistoryStep['kind'], text: string, part?: RunPart): HistoryStep => ({ at: task.updatedAt, stage, kind, actor: 'Factory', text, links: [], ...(part ? { part } : {}) });
  switch (task.state) {
    case 'new':
      return s('request', 'now', 'Waiting to start', 'request');
    case 'planning':
      return s('plan', 'now', 'Planning', 'plan');
    case 'plan_review':
      return s('approve', 'needs', 'Waiting for a person to approve the plan', 'approve');
    case 'approved':
      return s('build', 'now', 'Building', 'build');
    case 'building':
      return s('build', 'now', runs.some((r) => r.taskId === task.id && r.role === 'tests' && !r.endedAt) ? 'Writing the tests first' : 'Building', 'build');
    case 'test_review':
      return s('build', 'needs', 'Waiting for you to check the tests', 'build');
    case 'reviewing':
      if (runs.some((r) => r.taskId === task.id && roleOf(r) === 'ci' && !r.endedAt)) return s('local-ci', 'now', 'Running your CI locally', 'local-ci');
      if (runs.some((r) => r.taskId === task.id && r.role === 'visual' && !r.endedAt)) return s('review', 'now', 'Opening the changed screens', 'visual');
      return runs.some((r) => r.taskId === task.id && r.role === 'challenge' && !r.endedAt) ? s('challenge', 'now', 'Challenging the review', 'challenge') : s('review', 'now', 'Reviewing', 'review');
    case 'fixing':
      if (task.findings?.some((f) => f.ci)) return s('ci-fixes', 'now', 'Fixing the failing CI', 'fix');
      // A round the person asked for is theirs, not one of the workflow's.
      if (task.findings?.some((f) => f.askedBy)) return s('review', 'now', task.findings.some((f) => f.note) ? 'Working on your note' : 'Fixing what you asked for', 'fix');
      return s('review', 'now', `Fixing, round ${task.fixRounds + 1} of ${task.fixGrant}`, 'fix');
    case 'pr_open':
      return s('pr', 'now', 'Waiting for the pull request to merge');
    default:
      return null;
  }
}

/**
 * The top step of a paused task. Its state still says an agent has the task, but once the run that
 * was going has ended, nothing happens until you resume.
 */
function paused(step: HistoryStep | null, task: Task, runs: AgentRun[], held: Hold | null): HistoryStep | null {
  if (!held || step?.kind !== 'now' || runs.some((r) => r.taskId === task.id && !r.endedAt)) return step;
  const why = held.reason === 'cost limit' ? 'Paused at its cost limit' : 'Paused';
  return { ...step, at: held.at, kind: 'needs', text: `${why}. Resume to carry on.` };
}

/** Why an approved task has not started to build. */
function waitingText(w: Wait): string {
  const names = w.tasks.map((n) => `#${n}`).join(' and ');
  const many = w.tasks.length > 1;
  if (w.why === 'files') return `Waiting to build until ${names} ${many ? 'are' : 'is'} merged or closed: ${w.files.join(', ')} ${w.files.length > 1 ? 'are' : 'is'} changed there too`;
  return `Waiting to build until ${names} ${many ? 'finish' : 'finishes'}`;
}

/** The task's timeline, newest first. */
export function buildHistory(task: Task, events: LedgerEvent[], runs: AgentRun[], viewer: string | null, held: Hold | null = null, waitsFor: Wait | null = null): HistoryStep[] {
  const mine = events.filter((e) => e.payload?.task === task.id).sort((a, b) => a.seq - b.seq);
  const fromEvents: { e: LedgerEvent; s: HistoryStep }[] = [];
  let prev: StageId = 'request';
  let prs = 0;
  for (const e of mine) {
    let s = fromEvent(task, e, prev, viewer);
    if (!s) continue;
    // The second time the PR is "opened" it was pushed to again.
    if (e.type === 'task.pr_opened' && prs++ > 0) s = { ...s, text: `PR #${(e.payload as Record<string, unknown>).pr ?? task.prNumber} updated` };
    // A request that changed after its plan was written sets that plan aside.
    if (e.type === 'task.plan_stale') {
      const last = [...fromEvents].reverse().find((x) => x.e.type === 'task.planned');
      if (last) last.s = { ...last.s, replaced: true };
    }
    fromEvents.push({ e, s });
    prev = s.stage;
  }
  const taken = new Set<number>();
  const own = runs.filter((r) => r.taskId === task.id);
  const loose: HistoryStep[] = [];
  // What each specialist said, from the events, oldest first: one for each review that had any.
  const told = mine.filter((e) => e.type === 'task.lenses');
  const nested = new Set<LedgerEvent>();
  for (const item of passes(own)) {
    const pass = 'main' in item && item.lenses.size > 0 && item.main.length > 0 ? item : null;
    const all = 'main' in item ? [...item.main, ...[...item.lenses.values()].flat()] : [item];
    const r = 'main' in item ? (item.main[0] ?? all[0]) : item;
    let step = fromRun(r);
    let endedAt = r.endedAt;
    let ok = r.ok;
    if (pass) {
      const running = all.find((x) => !x.endedAt);
      endedAt = running ? null : all.reduce((a, x) => (Date.parse(x.endedAt!) > Date.parse(a) ? x.endedAt! : a), all[0].endedAt!);
      ok = all.every((x) => x.ok);
      const names = [...pass.lenses.keys()];
      const event = running ? undefined : told.find((e) => !nested.has(e) && Math.abs(Date.parse(e.ts) - Date.parse(endedAt!)) <= PAIR_MS);
      if (event) nested.add(event);
      const said = (Array.isArray(event?.payload?.by) ? event.payload.by : []) as LensSaid[];
      const reviewers = names.map((n) => specialist(n, pass.lenses.get(n)!, said.find((x) => x.name === n)));
      const working = reviewers.find((x) => x.running);
      step = {
        ...step,
        reviewers,
        ...(running
          ? { at: running.startedAt, kind: 'now' as const, text: working ? `${working.name} reviewer running` : step.text, durationMs: undefined }
          : { at: endedAt!, durationMs: spent(all) }),
      };
    } else if ('main' in item) {
      // Without both sides there is nothing to nest: each run is its own step.
      for (const x of all.filter((x) => x !== r)) loose.push(fromRun(x));
    }
    if (r.role === 'tests') {
      // A writer run that starts after the tests were sent back is the rewrite.
      const last = [...mine].reverse().find((e) => (e.type === 'task.tests_rewrite' || e.type === 'task.tests_written') && Date.parse(e.ts) <= Date.parse(r.startedAt));
      if (last?.type === 'task.tests_rewrite') {
        const t = r.endedAt ? took(r.startedAt, r.endedAt) : '';
        step = { ...step, text: !r.endedAt ? 'Rewriting the tests after review' : r.ok ? `Tests rewritten after review in ${t}` : step.text };
      }
    }
    const wants = endedAt && ok ? RESULT_OF[roleOf(r)] : undefined;
    const end = endedAt ? Date.parse(endedAt) : NaN;
    const i = wants
      ? fromEvents.findIndex((x, j) => !taken.has(j) && wants.includes(x.e.type) && Math.abs(Date.parse(x.e.ts) - end) <= PAIR_MS)
      : -1;
    if (i < 0) {
      loose.push(step);
      continue;
    }
    taken.add(i);
    const ev = fromEvents[i].s;
    const said = roleOf(r) === 'fix' || roleOf(r) === 'review' ? step.note : undefined;
    fromEvents[i].s = {
      ...ev,
      ...(step.reviewers ? { reviewers: step.reviewers } : {}),
      actor: step.actor,
      durationMs: step.durationMs,
      ...(step.logPath ? { logPath: step.logPath } : {}),
      ...(step.runId ? { runId: step.runId } : {}),
      ...(said && !ev.note ? { note: said } : {}),
    };
  }
  // Specialists shown under their review need no step of their own.
  const steps = [...fromEvents.filter((x) => !nested.has(x.e)).map((x) => x.s), ...loose];
  steps.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const step = current(task, runs);
  const queued = waitsFor && step ? { ...step, text: waitingText(waitsFor), waiting: true as const } : step;
  const now = paused(queued, task, runs, held);
  const all = now ? [{ ...now, current: true as const }, ...steps] : steps;
  // Once PR comments came in, the fixing, testing, reviewing and challenging that follow are that round's work.
  const comments = mine.find((e) => e.type === 'task.pr_comments');
  if (!comments) return all;
  const from = Date.parse(comments.ts);
  const AFTER_PR = new Set<StageId>(['build', 'local-ci', 'review', 'challenge']);
  return all.map((s) => (AFTER_PR.has(s.stage) && Date.parse(s.at) > from ? { ...s, stage: 'pr-fixes' } : s));
}
