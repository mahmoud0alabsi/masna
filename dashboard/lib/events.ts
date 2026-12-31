// Every event the ledger records, in plain words: a short label, and a full line saying who did
// it and what they did. Nothing here ever returns the event's internal name; a type this file
// does not know gets a general sentence for its family instead.

export type Who = 'you' | 'agent' | 'masna' | 'source';
export type EventKind = 'tasks' | 'prs' | 'settings' | 'other';

export interface EventLine {
  who: Who;
  /** The name beside the dot: You, Masna, Build agent, GitHub. */
  name: string;
  /** What they did, starting with the verb, since the name is beside it. */
  text: string;
  kind: EventKind;
  task: number | null;
  pr: number | null;
  /** Good news: a task finished, a merge stayed green. */
  good?: boolean;
  /** Bookkeeping that only repeats the line next to it; History leaves it out. */
  quiet?: boolean;
}

const LABELS: Record<string, string> = {
  'gate.decision': 'Gate decided',
  'pr.outcome': 'PR closed or merged',
  'report.posted': 'Verdict posted to GitHub',
  'enforce.approved': 'Approved in the dashboard',
  'enforce.merged': 'Merged by Masna',
  'enforce.merge_refused': 'GitHub refused the merge',
  'enforce.enqueued': 'Added to the merge queue',
  'enforce.auto_merge_enabled': 'GitHub auto-merge turned on',
  'enforce.disarmed': 'Taken out of auto-merge',
  'enforce.disarm_failed': 'Could not take out of auto-merge',
  'enforce.disarm_gave_up': 'Gave up taking out of auto-merge',
  'enforce.branch_updated': 'Branch updated',
  'enforce.group_checked': 'Merge group checked',
  'enforce.tier_on': 'Auto-merge turned on for a risk level',
  'enforce.tier_off': 'Risk level sent back to a person',
  'enforce.kill_on': 'Auto-merging stopped',
  'enforce.kill_off': 'Auto-merging resumed',
  'enforce.drop_back': 'Risk level dropped back',
  'revert.watching': 'Watching CI after the merge',
  'revert.rerun_requested': 'Re-ran CI after the merge',
  'revert.reverting': 'Opening a revert',
  'revert.revert_open': 'Revert opened',
  'revert.reverted': 'Revert merged',
  'revert.reported': 'Broken merge reported',
  'revert.skipped': 'Stopped watching the merge',
  'revert.unconfirmed': 'Failure after merge not confirmed',
  'revert.would_revert': 'Would have reverted',
  'revert.clean': 'Merge stayed green',
  'branch.deleted': 'Branch deleted',
  'branch.restored': 'Branch restored',
  'branch.gone': 'Branch already deleted',
  'branch.kept': 'Branch kept',
  'branch.failed': 'Branch could not be deleted',
  'branch.choice': 'Branch choice made',
  'task.created': 'Task created',
  'task.linked': 'Task linked',
  'task.synced': 'Task synced',
  'task.planning': 'Planning started',
  'task.planned': 'Plan written',
  'task.plan_skipped': 'Planning skipped',
  'task.plan_stale': 'Plan out of date',
  'task.revise_requested': 'Changes to the plan requested',
  'task.approved': 'Plan approved',
  'task.tests_written': 'Tests written first',
  'task.tests_skipped': 'No tests written first',
  'task.tests_rewrite': 'Tests sent back to their writer',
  'task.tests_waiting': 'Tests held for approval',
  'task.tests_disputed': 'Locked test disputed',
  'task.tests_approved': 'Tests approved',
  'task.tests_kept': 'Tests kept',
  'task.tests_revise': 'Changes to the tests requested',
  'task.tests_restored': 'Locked tests put back',
  'task.building': 'Build started',
  'task.built': 'Build finished',
  'task.adopted': 'Existing branch adopted',
  'task.local_ci': 'CI run locally',
  'task.reviewing': 'Review started',
  'task.lenses': 'Specialists reviewed',
  'task.probed': 'Reviewer tests run',
  'task.review_blocked': 'Review found blocking issues',
  'task.debated': 'Review challenged',
  'task.fixed': 'Fix round done',
  'task.pr_opened': 'Pull request opened',
  'task.pr_after_cancel': 'PR opened after cancel',
  'task.pr_review_requested': 'Your pull request came in',
  'task.pr_reviewed': 'Pull request reviewed',
  'task.pr_comments': 'Review comments came in',
  'task.comment_skipped': 'Comment skipped',
  'task.pr_ci_fix_requested': 'CI fix asked for',
  'task.ci_failed': 'CI failed on GitHub',
  'task.ci_fixed': 'CI fix pushed',
  'task.ci_green': 'CI passes again',
  'task.step_preparing': 'Preparing a manual step',
  'task.step_prepared': 'Manual step ready',
  'task.step_pushed': 'Manual step pushed',
  'task.step_redo': 'Manual step sent back',
  'task.step_done': 'Manual step done',
  'task.conflict': 'Conflict with the default branch',
  'task.conflict_resolved': 'Conflict resolved',
  'task.unprotected_push': 'Pushed without branch protection',
  'task.step_failed': 'A step failed',
  'task.retried': 'Task retried',
  'task.fix_requested': 'Fix asked of the agent',
  'task.sent_back': 'Pull request sent back with a note',
  'task.hint': 'Hint given to the agents',
  'task.note': 'Note sent to the agents',
  'task.note_delivered': 'The working agent got the note',
  'task.note_missed': 'The note waits for the next agent',
  'task.finding_dismissed': 'Finding set aside',
  'task.finding_restored': 'Finding brought back',
  'task.findings_settled': 'Nothing left that blocks',
  'task.paused': 'Task paused',
  'task.resumed': 'Task resumed',
  'task.accepted': 'Accepted as it is',
  'task.stuck': 'Task stuck',
  'task.cancelled': 'Task cancelled',
  'task.back_to_plan': 'Back to the plan',
  'task.reopened': 'Reopened',
  'task.done': 'Task done',
  'config.changed': 'Settings changed',
  'config.project_added': 'Project added',
  'config.workers_changed': 'Limits changed',
  'config.agent_updates': 'Agent tool updates switched',
  'config.key_saved': 'Key saved',
  'config.approver_set': 'Approver set',
  'config.policy_pr_opened': 'Policy file pull request opened',
  'config.file_pr_saved': 'Rules pull request saved',
  'github_app.created': 'GitHub bot created',
  'github_app.connected': 'GitHub bot connected',
  'github_app.disconnected': 'GitHub bot disconnected',
};

/** What a whole family of events is about, for a type this file has no words for yet. */
const FAMILY: [prefix: string, label: string, kind: EventKind][] = [
  ['task.', 'Task updated', 'tasks'],
  ['gate.', 'Pull request judged', 'prs'],
  ['pr.', 'Pull request updated', 'prs'],
  ['report.', 'Verdict posted to GitHub', 'prs'],
  ['enforce.', 'Auto-merge updated', 'prs'],
  ['revert.', 'Main checked after a merge', 'prs'],
  ['branch.', 'Branch updated', 'prs'],
  ['config.', 'Settings changed', 'settings'],
  ['github_app.', 'GitHub bot changed', 'settings'],
];
const familyOf = (type: string) => FAMILY.find(([p]) => type.startsWith(p));

/** A short label for an event type. Never the type itself. */
export function eventLabel(type: string): string {
  return LABELS[type] ?? familyOf(type)?.[1] ?? 'Something was recorded';
}

const VERDICT: Record<string, string> = {
  needs_human: 'needs you',
  would_auto_merge: 'can merge',
  blocked: 'blocked',
  pending: 'waiting for CI',
  not_ready: 'still a draft',
};

/** Settings fields in the words the Settings page uses. */
const FIELD: Record<string, string> = {
  mode: 'how much Masna may do',
  advisoryChannel: 'where verdicts are posted',
  tokenEnv: 'the read token',
  writeTokenEnv: 'the write token',
  pushTokenEnv: 'the push token',
  pipeline: 'the task pipeline',
  tasksAtOnce: 'how many tasks build at once',
  allowUnprotectedBranch: 'branch protection',
  prs: 'which pull requests are judged',
  githubLogin: 'your GitHub username',
  deleteBranch: 'what happens to merged branches',
  agent: 'the build settings',
  enforce: 'the auto-merge settings',
  linear: 'the Linear settings',
  board: 'the GitHub board settings',
  workflow: 'the workflow',
};
const words = (s: unknown) => String(s ?? '').replaceAll(/[._]+/g, ' ').trim();
const fieldList = (f: unknown): string => {
  const names = Array.isArray(f) ? f.map((x) => FIELD[String(x)] ?? words(x)) : [];
  if (!names.length) return 'the settings';
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
};

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const cut = (s: unknown, n = 140) => {
  const t = String(s ?? '').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const AGENT = { plan: 'Plan agent', tests: 'Tests agent', build: 'Build agent', review: 'Review agent', challenge: 'Challenger', fix: 'Fix agent' } as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type P = Record<string, any>;

/**
 * One event as a line of History. `me` is who is signed in: their own actions read "You", and so
 * does anyone's on a computer with one person; another person's name shows as it was recorded.
 */
export function describeEvent(type: string, payload: unknown, me: string | null = null): EventLine {
  const p: P = (payload as P) ?? {};
  const task = num(p.task) ?? num(p.taskId);
  const pr = num(p.pr) ?? num(p.prNumber);
  const PR = `PR #${pr ?? '?'}`;
  const person = typeof p.by === 'string' && p.by && p.by !== me && !p.by.includes('@') && p.by !== 'dashboard' ? String(p.by) : 'You';
  const line = (who: Who, name: string, text: string, kind: EventKind, o: Partial<EventLine> = {}): EventLine => ({ who, name, text, kind, task, pr, ...o });
  const you = (text: string, kind: EventKind, o: Partial<EventLine> = {}) => line('you', person, text, kind, o);
  const masna = (text: string, kind: EventKind, o: Partial<EventLine> = {}) => line('masna', 'Masna', text, kind, o);
  const agent = (a: keyof typeof AGENT, text: string, o: Partial<EventLine> = {}) => line('agent', AGENT[a], text, 'tasks', o);
  const github = (text: string, kind: EventKind, o: Partial<EventLine> = {}) => line('source', 'GitHub', text, kind, o);
  const files = (n: unknown) => (Number(n) > 0 ? `, ${plural(Number(n), 'file')}` : '');
  const why = (s: unknown) => (String(s ?? '').trim() ? `: ${cut(s)}` : '');

  switch (type) {
    // Pull requests and the gate
    case 'gate.decision':
      return masna(`The gate judged ${PR}: ${VERDICT[p.verdict] ?? words(p.verdict)}${p.final_tier ? `, ${p.final_tier} risk` : ''}`, 'prs');
    case 'report.posted':
      return masna(`Posted the verdict on ${PR}`, 'prs', { quiet: true });
    case 'pr.outcome':
      if (p.state === 'merged') return github(p.reverted ? `${PR} was merged, then reverted` : `${PR} was merged`, 'prs');
      if (p.state === 'closed') return github(`${PR} was closed without merging`, 'prs');
      return github(p.changesRequested ? `Changes were asked for on ${PR}` : `${PR} got a review`, 'prs');
    case 'enforce.approved':
      return you(`Approved ${PR} to merge`, 'prs');
    case 'enforce.merged':
      return masna(p.approved_by ? `Merged ${PR} after ${p.approved_by === me || String(p.approved_by).includes('@') ? 'your' : `${p.approved_by}’s`} approval` : `Merged ${PR} by your rules, without you`, 'prs', { good: true });
    case 'enforce.merge_refused':
      return github(`Refused to merge ${PR}${why(p.message)}`, 'prs');
    case 'enforce.enqueued':
      return masna(`Added ${PR} to the merge queue`, 'prs');
    case 'enforce.auto_merge_enabled':
      return masna(`Turned on GitHub auto-merge for ${PR}`, 'prs');
    case 'enforce.disarmed':
      return masna(`Took ${PR} out of auto-merge${why(p.why)}`, 'prs');
    case 'enforce.disarm_failed':
      return masna(`Could not take ${PR} out of auto-merge`, 'prs');
    case 'enforce.disarm_gave_up':
      return masna(`Gave up taking ${PR} out of auto-merge`, 'prs');
    case 'enforce.branch_updated':
      return masna(`Updated the branch of ${PR}`, 'prs');
    case 'enforce.group_checked':
      return masna(`Checked a merge group of ${plural(Array.isArray(p.prs) ? p.prs.length : 0, 'pull request')}`, 'prs');
    case 'revert.watching':
      return masna(`Started watching main after ${PR} merged`, 'prs', { quiet: true });
    case 'revert.clean':
      return masna(`Main stayed green after ${PR} merged`, 'prs', { good: true });
    case 'revert.rerun_requested':
      return masna(`Re-ran CI on main after ${PR} merged, to rule out a flaky test`, 'prs');
    case 'revert.reverting':
      return masna(`Main broke after ${PR} merged: opening a revert`, 'prs');
    case 'revert.revert_open':
      return masna(`Opened a revert of ${PR}`, 'prs');
    case 'revert.reverted':
      return masna(`Reverted ${PR}`, 'prs');
    case 'revert.reported':
      return masna(`Reported that main broke after ${PR} merged`, 'prs');
    case 'revert.would_revert':
      return masna(`Would have reverted ${PR}, but only watches in this mode`, 'prs');
    case 'revert.unconfirmed':
      return masna(`CI failed once on main after ${PR} merged, but not again`, 'prs');
    case 'revert.skipped':
      return masna(`Stopped watching main after ${PR} merged`, 'prs');
    case 'branch.deleted':
      return p.by && p.by !== 'masna' ? you(`Deleted the branch of ${PR}`, 'prs') : masna(`Deleted the branch of ${PR}`, 'prs');
    case 'branch.restored':
      return you(`Restored the branch of ${PR}`, 'prs');
    case 'branch.gone':
      return masna(`The branch of ${PR} was already deleted`, 'prs');
    case 'branch.kept':
      return masna(`Kept the branch of ${PR}`, 'prs');
    case 'branch.failed':
      return masna(`Could not delete the branch of ${PR}`, 'prs');
    case 'branch.choice':
      return you(p.choice === 'keep' ? `Chose to keep the branch of ${PR} after it merges` : p.choice === 'delete' ? `Chose to delete the branch of ${PR} after it merges` : `Left the branch of ${PR} to the project setting`, 'prs');

    // Tasks
    case 'task.created': {
      const title = p.title ? ` “${cut(p.title, 90)}”` : '';
      if (p.source === 'linear') return line('source', 'Linear', `A new task came in${p.linear ? ` from ${p.linear}` : ''}:${title || ' no title'}`, 'tasks');
      if (p.source === 'github') return github(`A new task came in from the board:${title || ' no title'}`, 'tasks');
      if (p.source === 'pr') return github('Your pull request came in for review', 'tasks');
      return you(`Asked for${title || ' a new task'}`, 'tasks');
    }
    case 'task.linked':
      return masna(p.board ? 'Added the task to the GitHub board' : `Linked the task to Linear${p.linear ? ` as ${p.linear}` : ''}`, 'tasks', { quiet: true });
    case 'task.synced':
      return masna(p.from === 'github' ? 'Synced the task from the GitHub board' : 'Synced the task from Linear', 'tasks', { quiet: true });
    case 'task.planning':
      return masna('Started planning', 'tasks', { quiet: true });
    case 'task.planned':
      if (p.mode === 'off') return masna('Waiting for you: no plan was written', 'tasks');
      return agent('plan', p.mode === 'task' ? `Read your task as the plan${files(p.files)}` : `Wrote the plan${files(p.files)}`);
    case 'task.plan_skipped':
      return masna('Skipped planning: straight to the build', 'tasks', { quiet: true });
    case 'task.plan_stale':
      return masna(`Set the plan aside${why(p.reason)}`, 'tasks');
    case 'task.revise_requested':
      return you('Asked for changes to the plan', 'tasks');
    case 'task.approved':
      if (p.via === 'workflow' || !p.by) return masna('Started the build: this workflow asks for no plan approval', 'tasks');
      return you(p.via === 'linear' ? 'Approved the plan in Linear' : 'Approved the plan', 'tasks');
    case 'task.tests_written':
      return agent('tests', `${p.rewritten ? 'Rewrote the tests' : 'Wrote the tests first'}${files(Number(p.files ?? 0) + Number(p.hidden ?? 0))}`);
    case 'task.tests_skipped':
      return agent('tests', `Wrote no tests first${why(p.reason)}`);
    case 'task.tests_rewrite':
      return masna('Sent the tests back to their writer', 'tasks');
    case 'task.tests_waiting':
      return masna(p.why === 'not_red' ? 'The new tests already pass: held for you to decide' : 'Held the tests for your approval', 'tasks');
    case 'task.tests_disputed':
      return agent('build', 'Said a locked test is wrong');
    case 'task.tests_approved':
      return you('Approved the tests', 'tasks');
    case 'task.tests_kept':
      return you('Kept the tests as they are', 'tasks');
    case 'task.tests_revise':
      return you('Asked for changes to the tests', 'tasks');
    case 'task.tests_restored':
      return masna('Put the locked tests back', 'tasks');
    case 'task.building':
      return masna('Started the build', 'tasks', { quiet: true });
    case 'task.built':
      return agent('build', `Built the change${files(p.files)}`);
    case 'task.adopted':
      return masna('Picked up work already pushed to the branch', 'tasks');
    case 'task.local_ci': {
      if (p.note) return masna(`Could not run your CI on this computer${why(p.note)}`, 'tasks');
      const jobs: P[] = Array.isArray(p.jobs) ? p.jobs : [];
      const failed = jobs.filter((j) => j && j.ok === false && !j.skipped).map((j) => String(j.name));
      return masna(failed.length ? `Ran your CI on this computer: ${failed.join(', ')} failed` : 'Ran your CI on this computer: it passed', 'tasks');
    }
    case 'task.reviewing':
      return masna('Started the review', 'tasks', { quiet: true });
    case 'task.lenses':
      return agent('review', `Reviewed with specialists${Array.isArray(p.lenses) && p.lenses.length ? `: ${p.lenses.join(', ')}` : ''}`);
    case 'task.probed':
      return agent('review', `Had ${plural(Number(p.ran ?? 0), 'test')} run: ${Number(p.confirmed ?? 0)} confirmed, ${Number(p.dropped ?? 0)} dropped`);
    case 'task.review_blocked':
      return agent('review', `Found ${plural(Number(p.blocking ?? 0), 'blocking problem')}`);
    case 'task.debated': {
      const parts = (['agreed', 'downgraded', 'contested', 'withdrawn', 'added'] as const).filter((k) => Number(p[k]) > 0).map((k) => `${p[k]} ${k}`);
      return agent('challenge', `Went through the review: ${parts.length ? parts.join(', ') : 'nothing to argue about'}`);
    }
    case 'task.fixed':
      return agent('fix', `Finished fix round ${Number(p.round ?? 1)}`);
    case 'task.pr_opened':
      return masna(`Opened ${PR}`, 'tasks');
    case 'task.pr_after_cancel':
      return masna(`Opened ${PR} just as the task was cancelled`, 'tasks');
    case 'task.pr_review_requested':
      return github(`Your ${PR} came in for review`, 'tasks');
    case 'task.pr_reviewed':
      return agent('review', `Reviewed ${PR}: ${plural(Number(p.findings ?? 0), 'finding')}${Number(p.blocking) > 0 ? `, ${p.blocking} blocking` : ''}`);
    case 'task.pr_comments':
      return github(`${plural(Number(p.comments ?? 0), 'review comment')} on ${PR}${Array.isArray(p.authors) && p.authors.length ? ` from ${p.authors.join(', ')}` : ''}`, 'tasks');
    case 'task.comment_skipped':
      return masna(`Skipped a comment on ${PR}: it is not from your account`, 'tasks');
    case 'task.pr_ci_fix_requested':
      return masna(`Asked the fix agent to fix CI on ${PR}`, 'tasks');
    case 'task.ci_failed':
      return github(`CI failed on ${PR}${Array.isArray(p.checks) && p.checks.length ? ` (${p.checks.join(', ')})` : ''}`, 'tasks');
    case 'task.ci_fixed':
      return agent('fix', `Pushed a CI fix to ${PR}`);
    case 'task.ci_green':
      return github(`CI passes again on ${PR}`, 'tasks', { good: true });
    case 'task.step_preparing':
      return masna(`Preparing manual step ${p.step}`, 'tasks');
    case 'task.step_prepared':
      return agent('fix', p.ready ? `Manual step ${p.step} is ready for your approval` : `Manual step ${p.step} is yours to do`);
    case 'task.step_pushed':
      return you(`Approved manual step ${p.step}`, 'tasks');
    case 'task.step_redo':
      return you(`Asked for changes to manual step ${p.step}`, 'tasks');
    case 'task.step_done':
      return you(`Marked manual step ${p.step} done`, 'tasks');
    case 'task.conflict':
      return masna(`${PR} conflicts with the default branch: resolving, try ${Number(p.round ?? 1)} of ${Number(p.of ?? 1)}`, 'tasks');
    case 'task.conflict_resolved':
      return agent('fix', `Resolved the conflict on ${PR}${files(Array.isArray(p.files) ? p.files.length : 0)}`);
    case 'task.unprotected_push':
      return masna(`Pushed to ${p.defaultBranch ?? 'the default branch'} without branch protection`, 'tasks');
    case 'task.step_failed':
      return masna(`A step failed and is tried again${why(p.error)}`, 'tasks');
    case 'task.stuck':
      return masna(`The task is stuck${why(p.reason)}`, 'tasks');
    case 'task.paused':
      return p.reason === 'cost limit' ? masna('Paused the task at its cost limit', 'tasks') : you('Paused the task', 'tasks');
    case 'task.resumed':
      return you('Resumed the task', 'tasks');
    case 'task.accepted':
      return you(`Accepted the task as it is and readied ${PR}`, 'tasks');
    case 'task.findings_settled':
      return masna('Nothing left blocks the pull request, so no more agents run', 'tasks');
    case 'task.retried':
      return you(Number(p.more) > 0 ? `Allowed ${plural(Number(p.more), 'more fix round')}` : 'Retried the task', 'tasks');
    case 'task.fix_requested': {
      const found = Array.isArray(p.findings) ? (p.findings as { message?: unknown }[]) : [];
      const what = found.length === 1 && found[0]?.message ? `: “${cut(String(found[0].message), 90)}”` : '';
      return you(`Asked the agent to fix ${found.length > 1 ? plural(found.length, 'finding') : 'a finding'} on ${PR}${what}`, 'tasks');
    }
    case 'task.sent_back':
      return you(`Sent ${PR} back with a note${p.note ? `: “${cut(String(p.note), 90)}”` : ''}`, 'tasks');
    case 'task.hint':
      return you(`Gave the agents a hint${p.note ? `: “${cut(String(p.note), 90)}”` : ''}`, 'tasks');
    case 'task.note':
      return you(`${p.stop ? 'Stopped the agent' : 'Sent the agents a note'}${p.note ? `: “${cut(String(p.note), 90)}”` : ''}`, 'tasks');
    case 'task.note_delivered':
      return masna(p.stop ? 'The working agent stopped and read your words' : 'The working agent got your note', 'tasks');
    case 'task.note_missed':
      return masna('Your note waits for the next agent', 'tasks');
    case 'task.finding_dismissed': {
      const f = (p.finding ?? {}) as { message?: unknown };
      return you(`Said a finding is not a problem${f.message ? `: “${cut(String(f.message), 90)}”` : ''}`, 'tasks');
    }
    case 'task.finding_restored': {
      const f = (p.finding ?? {}) as { message?: unknown };
      return you(`Brought a finding back${f.message ? `: “${cut(String(f.message), 90)}”` : ''}`, 'tasks');
    }
    case 'task.back_to_plan':
      return p.by ? you('Took the task back to its plan', 'tasks') : masna('Took the task back to its plan', 'tasks');
    case 'task.reopened':
      return masna(p.from === 'github' ? 'Its card was moved back, so a new task took it over' : 'Its issue was reopened, so a new task took it over', 'tasks');
    case 'task.cancelled':
      return p.by ? you('Cancelled the task', 'tasks') : masna('Cancelled the task', 'tasks');
    case 'task.done':
      return p.by && p.by !== 'github' ? you('Marked the task done', 'tasks', { good: true }) : masna(pr !== null ? `The task is done: ${PR} merged` : 'The task is done', 'tasks', { good: true });

    // Settings
    case 'config.changed':
      return you(`Changed ${fieldList(p.fields)}`, 'settings');
    case 'config.workers_changed':
      return you(`Set the limits to ${plural(Number(p.jobs ?? 0), 'job')} and ${plural(Number(p.agents ?? 0), 'agent')} at once`, 'settings');
    case 'config.project_added':
      return you(`Added this project${p.repo ? ` (${p.repo})` : ''}`, 'settings');
    case 'config.key_saved':
      return you(`Saved the key ${p.name ?? ''}`.trim(), 'settings');
    case 'config.approver_set':
      return you('Set who approves plans from this dashboard', 'settings');
    case 'config.policy_pr_opened':
      return you(`Opened ${PR} with the policy file`, 'settings');
    case 'config.file_pr_saved':
      return you(`Saved a change to ${p.path === 'MASNA.md' ? 'the agent rules' : 'the policy'} in ${PR}`, 'settings');
    case 'github_app.created':
    case 'github_app.connected':
      return you(`Connected the GitHub bot${p.app ? ` ${p.app}` : ''}`, 'settings');
    case 'github_app.disconnected':
      return you('Disconnected the GitHub bot', 'settings');
    case 'enforce.kill_on':
      return you(`Stopped auto-merging${p.scope === 'global' ? ' in every project' : ''}`, 'settings');
    case 'enforce.kill_off':
      return you('Resumed auto-merging', 'settings');
    case 'enforce.tier_on':
      return you(`Switched auto-merge on for ${p.tier} risk${p.forced ? ', before it graduated' : ''}`, 'settings');
    case 'enforce.tier_off':
      return you(`Sent ${p.tier} risk back to a person`, 'settings');
    case 'enforce.drop_back':
      return masna(`Sent ${p.tier} risk back to a person after ${PR}`, 'settings');
    default: {
      const f = familyOf(type);
      return masna(f?.[1] ?? 'Something was recorded', f?.[2] ?? 'other');
    }
  }
}
