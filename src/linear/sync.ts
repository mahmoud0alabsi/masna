// Two-way sync between factory tasks and Linear issues.
//
// Unless the project says `issues: all`, Masna works only on the issues of whoever owns the API
// key: those assigned to them, and their own that nobody is assigned to (which it assigns to them),
// so two people can use Masna on one Linear team without building the same issue.
//
// Linear owns the title and description; the factory owns the pipeline state.
// pull() brings issues, commands (/approve, /revise) and hand-made status moves
// in; push() writes the task's state, plan, progress and PR link out. A status
// move the factory cannot accept is moved back with a comment saying why, so
// the two sides never disagree silently.

import { needsPersonKey } from '../board/sync.ts';
import { workflowOf, type ProjectConfig } from '../config.ts';
import type { Policy } from '../policy.ts';
import { approveTask, cancelTask, closeTaskDone, keepStatusKey, reviseTask } from '../tasks/actions.ts';
import { publicName, requiredApprovers, resolveActor, type Actor } from '../tasks/approvals.ts';
import { hashText, type TaskStore } from '../tasks/store.ts';
import { isBoardCard, type Task, type TaskState } from '../tasks/types.ts';
import type { LinearApi, LinearIssue, LinearUser } from './client.ts';

export const TASK_MARKER = '<!-- masna:task -->';
/** Opens every comment: with a personal API key Linear shows it under the key owner's name. */
const TASK_HEAD = `${TASK_MARKER}\n🤖 **Masna** (automated)`;
/** Task states in which the sub-issues follow their parent's status. */
const WORKING: TaskState[] = ['building', 'reviewing', 'fixing', 'pr_open', 'done', 'stuck'];

/** Where the last failure to create a dashboard task's Linear issue is kept, for the task page. */
export const linkErrorKey = (taskId: number) => `linear:link_error:${taskId}`;

/** The labelled issues left alone because they are not yours, for the Tasks page. */
export const skippedKey = (projectId: string) => `linear:skipped:${projectId}`;
export interface SkippedIssue {
  id: string;
  key: string;
  title: string;
  url: string;
}
const SKIPPED_KEPT = 100;

/** Set once a task was handed to someone else: Masna says and changes nothing more on its issue. */
const handedKey = (taskId: number) => `linear:handed:${taskId}`;
/** Who the task's issue belongs to, once Masna has seen it assigned to them. */
const ownerKey = (taskId: number) => `linear:owner:${taskId}`;

/** 'claim': yours, but still to be assigned to you. */
const ownership = (issue: LinearIssue, me: LinearUser): 'mine' | 'claim' | 'theirs' =>
  issue.assigneeId === me.id ? 'mine' : !issue.assigneeId && issue.creatorId === me.id ? 'claim' : 'theirs';

const CLOSED: TaskState[] = ['done', 'cancelled'];
const STATE_WORDS: Record<TaskState, string> = {
  new: 'queued', planning: 'writing a plan', plan_review: 'waiting for plan approval', approved: 'approved, waiting to build',
  building: 'building', test_review: 'waiting for you to check its tests', reviewing: 'reviewing the change', fixing: 'fixing review findings', pr_open: 'pull request open',
  done: 'done', cancelled: 'cancelled', stuck: 'stuck: needs a person',
};

export interface PullResult {
  created: number;
  updated: number;
  commands: number;
  /** Tasks whose state or content changed, for the caller to advance. */
  touched: number[];
}

export class LinearSync {
  private p: ProjectConfig;
  private store: TaskStore;
  private api: LinearApi;
  private loadPolicy: () => Promise<Policy>;
  private log: (m: string) => void;
  private statesCache: { id: string; name: string }[] | null = null;
  private meCache: LinearUser | null = null;

  constructor(p: ProjectConfig, store: TaskStore, api: LinearApi, loadPolicy: () => Promise<Policy>, log: (m: string) => void) {
    if (!p.linear) throw new Error(`project ${p.id} has no linear settings`);
    this.p = p;
    this.store = store;
    this.api = api;
    this.loadPolicy = loadPolicy;
    this.log = log;
  }

  private get cfg() {
    return this.p.linear!;
  }

  /** The owner of the API key. A new key makes a new sync (tasks/wiring.ts), so it is asked once. */
  private async me(): Promise<LinearUser> {
    this.meCache ??= await this.api.viewer();
    return this.meCache;
  }

  private get onlyMine() {
    return this.cfg.issues !== 'all';
  }

  private async myName(): Promise<string> {
    const me = await this.me();
    return publicName(me.name || me.email);
  }

  private async teamStates() {
    this.statesCache ??= await this.api.teamStates(this.cfg.team);
    return this.statesCache;
  }

  async pull(): Promise<PullResult> {
    const out: PullResult = { created: 0, updated: 0, commands: 0, touched: [] };
    const touch = (id: number) => out.touched.includes(id) || out.touched.push(id);
    const cursorKey = `linear:issues:${this.p.id}`;
    // A new team, label, project or owner is a different set of issues: read it from the start.
    const me = this.onlyMine ? await this.me() : null;
    const scopeKey = `linear:scope:${this.p.id}`;
    const scope = JSON.stringify([this.cfg.team, this.cfg.label, this.cfg.project ?? null, me?.id ?? 'all']);
    const before = await this.store.getCursor(scopeKey);
    if (before !== scope) {
      // A scope saved before owners were part of it, for the same team, label and project: nothing was skipped then.
      if (before !== JSON.stringify([this.cfg.team, this.cfg.label, this.cfg.project ?? null])) {
        await this.store.setCursor(cursorKey, '');
        await this.store.setCursor(skippedKey(this.p.id), '');
        this.statesCache = null;
      }
      await this.store.setCursor(scopeKey, scope);
    }
    await this.linkUnlinked();
    const issues = await this.api.listIssues(this.cfg.team, this.cfg.label, (await this.store.getCursor(cursorKey)) || null, this.cfg.project);
    issues.sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : 1));
    // An issue the factory cannot take yet must be read again on a later poll, so the cursor stops before it.
    let holdAt: string | null = null;
    const skipped = new Map(this.parseSkipped(await this.store.getCursor(skippedKey(this.p.id))).map((i) => [i.id, i]));
    const closedNames = [this.cfg.states.done, this.cfg.states.cancelled];

    for (const issue of issues) {
      let task = await this.store.byLinearId(issue.id);
      // Reopened, and the project restarts those: the old task keeps its history and lets go of the issue.
      let reopened: Task | null = null;
      if (task && this.cfg.restartReopened && CLOSED.includes(task.state) && !closedNames.includes(issue.state) &&
        closedNames.includes((await this.store.getCursor(this.stateKey(task.id))) ?? '') && !(await this.store.getCursor(handedKey(task.id)))) {
        reopened = task;
        task = null;
      }
      if (!task) {
        if (closedNames.includes(issue.state)) continue;
        const own = me ? ownership(issue, me) : 'mine';
        if (own === 'theirs') {
          skipped.set(issue.id, { id: issue.id, key: issue.identifier, title: issue.title, url: issue.url });
          continue;
        }
        skipped.delete(issue.id);
        const workflow = workflowOf(this.p);
        if (!workflow.settings.buildTasks) {
          holdAt ??= issue.updatedAt; // this workflow does not build tasks: keep the issue for when one does
          continue;
        }
        if (me && own === 'claim') {
          try {
            await this.api.assign(issue.id, me.id);
          } catch (e) {
            // Not yours until it says so: tried again on the next poll.
            this.log(`[${this.p.id}] ${issue.identifier}: could not assign it to you: ${(e as Error).message}`);
            holdAt ??= issue.updatedAt;
            continue;
          }
        }
        const whole = await this.withSubIssues(issue, me);
        const writtenByYou = issue.creatorId === (await this.me()).id && !whole.byOthers;
        if (reopened) await this.store.update(reopened.id, { linearId: null }, { type: 'task.reopened', payload: { from: 'linear', status: issue.state } });
        task = await this.store.create({
          project: this.p.id, source: 'linear', title: issue.title, body: whole.description,
          linearId: issue.id, linearKey: issue.identifier, linearUrl: issue.url, workflow,
        });
        await this.store.setCursor(this.stateKey(task.id), issue.state);
        await this.saveSubIssues(task.id, whole.subs);
        await this.store.setCursor(this.labelKey(task.id), this.cfg.label);
        if (me) await this.store.setCursor(ownerKey(task.id), me.id);
        // Someone else's words: a person reads them before anything is built, whatever the workflow.
        if (!writtenByYou) await this.store.setCursor(needsPersonKey(task.id), 'the issue was written by someone else');
        out.created++;
        touch(task.id);
        continue;
      }
      if (await this.store.getCursor(handedKey(task.id))) {
        if (me && ownership(issue, me) !== 'theirs' && !closedNames.includes(issue.state)) {
          await this.noteOnce(task, 'assigned back', `This task stopped when the issue was given to someone else, so assigning it back does not restart it. To build it, open a new issue with the \`${this.cfg.label}\` label.`);
        }
        continue;
      }
      if (CLOSED.includes(task.state)) {
        await this.closedIssueMoved(task, issue);
        continue;
      }
      // Given to someone else: checkOpen stops the task, and nothing they do meanwhile steers it.
      if (me && !closedNames.includes(issue.state) && (await this.takenFromYou(task, issue, me))) continue;
      const whole = await this.withSubIssues(issue, me);
      if (whole.byOthers) await this.store.setCursor(needsPersonKey(task.id), 'a sub-issue was written by someone else');
      await this.saveSubIssues(task.id, whole.subs);
      task = await this.syncContent(task, { ...issue, description: whole.description }, touch, out);
      task = await this.syncStatus(task, issue, touch);
    }
    if (holdAt) await this.store.setCursor(cursorKey, new Date(Date.parse(holdAt) - 1).toISOString());
    else if (issues.length) await this.store.setCursor(cursorKey, issues[issues.length - 1].updatedAt);
    await this.checkSkipped(skipped, me);
    await this.checkOpen(touch, me);

    // Commands are read for every task waiting on a person, even if its issue did not show as updated.
    for (const task of (await this.store.list(this.p.id)).filter((t) => t.state === 'plan_review' && t.linearId && !isBoardCard(t.linearId))) {
      const pending = await this.store.getCursor(this.planPendingKey(task.id));
      if (pending && pending === (task.planHash ?? 'plan')) await this.push(task, { plan: true });
      out.commands += await this.readCommands(task, touch);
    }
    return out;
  }

  /**
   * With sub-issues on, the issue's text ends with those this task covers: yours or unassigned, still
   * open, and not labelled to be a task of their own.
   */
  private async withSubIssues(issue: LinearIssue, me: LinearUser | null): Promise<{ description: string; subs: LinearIssue[]; byOthers: boolean }> {
    const none = { description: issue.description, subs: [] as LinearIssue[], byOthers: false };
    if (!this.cfg.subIssues) return none;
    const closed = [this.cfg.states.done, this.cfg.states.cancelled];
    const open = (await this.api.subIssues(issue.id)).filter((c) => !closed.includes(c.state) && !c.labels.includes(this.cfg.label));
    const subs = open.filter((c) => !me || ownership(c, me) !== 'theirs');
    if (!subs.length) return none;
    const uid = (await this.me()).id;
    const list = subs.map((c) => `### ${c.identifier}: ${c.title}\n\n${c.description}`.trimEnd()).join('\n\n');
    const others = open.filter((c) => !subs.includes(c)).map((c) => `${c.identifier}: ${c.title}`);
    const note = others.length ? `\n\nAssigned to someone else, so not part of this task: ${others.join('; ')}.` : '';
    return { description: `${issue.description}\n\n## Sub-issues\n\n${list}${note}`, subs, byOthers: subs.some((c) => c.creatorId !== uid) };
  }

  /** Remembers which sub-issues the task covers, and where each was before Masna first moved it. */
  private async saveSubIssues(taskId: number, subs: LinearIssue[]): Promise<void> {
    if (!this.cfg.subIssues) return;
    const before = await this.savedSubIssues(taskId);
    const next = subs.map((c) => before.find((b) => b.id === c.id) ?? { id: c.id, from: c.state });
    await this.store.setCursor(`linear:subs:${taskId}`, JSON.stringify(next));
  }

  private async savedSubIssues(taskId: number): Promise<{ id: string; from: string }[]> {
    return JSON.parse((await this.store.getCursor(`linear:subs:${taskId}`)) || '[]');
  }

  /** Sub-issues go where the parent goes once work starts, and back where they were if it is cancelled. */
  private async moveSubIssues(task: Task): Promise<void> {
    if (!this.cfg.subIssues || (task.state !== 'cancelled' && !WORKING.includes(task.state))) return;
    const subs = await this.savedSubIssues(task.id);
    const to = task.state === 'cancelled' ? 'back' : this.cfg.states[task.state];
    const key = `linear:subs_at:${task.id}`;
    const last = await this.store.getCursor(key);
    // Never moved, so there is nothing to put back.
    if (!subs.length || last === to || (to === 'back' && !last)) return;
    const states = await this.teamStates();
    try {
      for (const s of subs) {
        const st = states.find((x) => x.name === (to === 'back' ? s.from : to));
        if (st) await this.api.setState(s.id, st.id);
      }
      await this.store.setCursor(key, to);
    } catch (e) {
      this.log(`[${this.p.id}] task ${task.num}: could not move its sub-issues: ${(e as Error).message}`);
    }
  }

  private async syncContent(task: Task, issue: LinearIssue, touch: (id: number) => void, out: PullResult): Promise<Task> {
    if (task.title === issue.title && task.body === issue.description) return task;
    // Someone else's issue, edited after you approved its plan: the build keeps the text you approved it with.
    if (!['new', 'planning', 'plan_review', 'approved'].includes(task.state) && (await this.store.getCursor(needsPersonKey(task.id)))) return task;
    const bodyHash = hashText(issue.description);
    let t = (await this.store.update(task.id, { title: issue.title, body: issue.description, bodyHash }, { type: 'task.synced', payload: { from: 'linear' } })) ?? task;
    out.updated++;
    touch(t.id);
    if (bodyHash !== task.bodyHash && t.planBodyHash && t.planBodyHash !== bodyHash && ['plan_review', 'approved'].includes(t.state)) {
      const r = await this.store.transition(t.id, ['plan_review', 'approved'], 'planning', { attempts: 0, approvedBy: null, approvedVia: null }, {
        type: 'task.plan_stale',
        payload: { reason: 'the Linear description changed after the plan was written' },
      });
      if (r) {
        t = r;
        await this.push(t, { comment: 'The description changed after the plan was written, so Masna is writing a new plan.' });
      }
    }
    return t;
  }

  private async syncStatus(task: Task, issue: LinearIssue, touch: (id: number) => void): Promise<Task> {
    const expected = this.cfg.states[task.state];
    if (issue.state === expected) return task;
    const lastWritten = await this.store.getCursor(this.stateKey(task.id));
    if (issue.state === lastWritten) {
      // Not a person's move: the factory's own last write is simply behind the task.
      await this.push(task);
      return task;
    }
    const move = await this.api.lastStateChange(issue.id);
    const who = move?.actorEmail ?? 'someone in Linear';
    touch(task.id);
    if (issue.state === this.cfg.states.cancelled) {
      const t = await cancelTask(this.store, task, who);
      await this.store.setCursor(this.stateKey(task.id), issue.state);
      return t ?? task;
    }
    if (issue.state === this.cfg.states.done) {
      const t = await closeTaskDone(this.store, task, who);
      await this.store.setCursor(this.stateKey(task.id), issue.state);
      return t ?? task;
    }
    if (issue.state === this.cfg.states.approved && task.state === 'plan_review') {
      // Linear's history can leave out who moved an issue (some workspaces return none through the API).
      // Without a name the move cannot count, so point people at /approve, which carries the author.
      if (!move?.actorEmail || move.toState !== issue.state) {
        const why = `Linear did not say who moved it to ${issue.state}, so it cannot count as an approval. Comment /approve on this issue instead`;
        if (!(await this.hasStatus(expected))) return this.noteOnce(task, issue.state, `Not approved: ${why}.`);
        await this.push(task, { force: true, comment: `Moved back to ${expected}: ${why}.` });
        return task;
      }
      const policy = await this.loadPolicy();
      const actor = { linearEmail: move.actorEmail };
      const refused = await this.notYours(policy, task, actor);
      const r = refused ? { ok: false as const, reason: refused } : await approveTask(this.store, policy, task, actor, 'linear');
      if (r.ok) {
        await this.store.setCursor(this.stateKey(task.id), issue.state);
        return r.task;
      }
      if (!(await this.hasStatus(expected))) return this.noteOnce(task, issue.state, `Not approved: ${r.reason}.`);
      await this.push(task, { force: true, comment: `Moved back to ${expected}: ${r.reason}.` });
      return task;
    }
    if (!(await this.hasStatus(expected))) {
      // The factory cannot move it back to a status the team does not have: note it once, never every poll.
      return this.noteOnce(task, issue.state, `${publicName(who)} moved this to ${issue.state}. Masna still has the task as ${STATE_WORDS[task.state]}; this team has no "${expected}" status to show that.`);
    }
    await this.push(task, {
      force: true,
      comment: `${publicName(who)} moved this to ${issue.state}, so Masna moved it back to ${expected}: the task is ${STATE_WORDS[task.state]}. ` +
        `To steer it, reply /approve or /revise <notes> while the plan waits, or move it to ${this.cfg.states.cancelled} to stop it.`,
    });
    return task;
  }

  /** Dashboard tasks whose Linear issue could not be created yet get another try on every poll. */
  private async linkUnlinked(): Promise<void> {
    // A task still in 'new' is linked by the pipeline as it starts; trying here too could make two issues.
    const waiting = (await this.store.list(this.p.id)).filter((t) => t.source === 'dashboard' && !t.linearId && t.state !== 'new' && !CLOSED.includes(t.state));
    for (const t of waiting) {
      const before = await this.store.getCursor(linkErrorKey(t.id));
      try {
        await this.createFor(t);
      } catch (e) {
        // Said once per new reason, not on every poll.
        if ((e as Error).message.slice(0, 300) !== before) this.log(`[${this.p.id}] task ${t.num}: could not create the Linear issue: ${(e as Error).message}`);
      }
    }
  }

  /**
   * A person moved the issue of a finished task to an open status. The factory does not restart
   * finished work, so it says that once instead of ignoring the move.
   */
  private async closedIssueMoved(task: Task, issue: LinearIssue): Promise<void> {
    const closedNames = [this.cfg.states.done, this.cfg.states.cancelled];
    if (closedNames.includes(issue.state)) return this.store.setCursor(this.stateKey(task.id), issue.state);
    if (issue.state === (await this.store.getCursor(this.stateKey(task.id)))) return;
    await this.noteOnce(
      task,
      issue.state,
      `This task is already ${STATE_WORDS[task.state]} in Masna, so moving the issue to ${issue.state} does not start it again. ` +
        `To build more, open a new issue with the \`${this.cfg.label}\` label.`,
    );
  }

  private parseSkipped(raw: string | null): SkippedIssue[] {
    try {
      return raw ? (JSON.parse(raw) as SkippedIssue[]) : [];
    } catch {
      return [];
    }
  }

  /** Drops from the skipped list what is no longer waiting: unlabelled, closed, moved away, gone, or now yours. */
  private async checkSkipped(skipped: Map<string, SkippedIssue>, me: LinearUser | null): Promise<void> {
    if (skipped.size) {
      const found = new Map((await this.api.issuesById([...skipped.keys()])).map((i) => [i.id, i]));
      for (const id of skipped.keys()) {
        const i = found.get(id);
        const waiting =
          me && i && i.labels.includes(this.cfg.label) && (!this.cfg.project || i.project === this.cfg.project) &&
          i.state !== this.cfg.states.done && i.state !== this.cfg.states.cancelled && ownership(i, me) === 'theirs';
        if (waiting) skipped.set(id, { id, key: i.identifier, title: i.title, url: i.url });
        else skipped.delete(id);
      }
    }
    const next = skipped.size ? JSON.stringify([...skipped.values()].slice(-SKIPPED_KEPT)) : '';
    if (next !== ((await this.store.getCursor(skippedKey(this.p.id))) ?? '')) await this.store.setCursor(skippedKey(this.p.id), next);
  }

  /** Whether an issue Masna saw as yours now belongs to someone else. Tasks from before this rule carry on. */
  private async takenFromYou(task: Task, issue: LinearIssue, me: LinearUser): Promise<boolean> {
    return ownership(issue, me) === 'theirs' && (await this.store.getCursor(ownerKey(task.id))) === me.id;
  }

  /**
   * What stops an open task from Linear's side: its issue lost the label, or was given to someone
   * else. Only the label the task was started with counts, so renaming the label in the settings
   * never stops running tasks.
   */
  private async checkOpen(touch: (id: number) => void, me: LinearUser | null): Promise<void> {
    const open = (await this.store.list(this.p.id)).filter((t) => t.linearId && !isBoardCard(t.linearId) && !CLOSED.includes(t.state));
    if (!open.length) return;
    const found = new Map((await this.api.issuesById(open.map((t) => t.linearId!))).map((i) => [i.id, i]));
    for (const task of open) {
      const issue = found.get(task.linearId!);
      if (!issue) continue; // not readable right now (deleted, archived or no access): never stop work on a guess
      const closed = issue.state === this.cfg.states.done || issue.state === this.cfg.states.cancelled;
      if (me && !closed) {
        if (await this.takenFromYou(task, issue, me)) {
          await this.handOver(task, touch);
          continue;
        }
        const own = ownership(issue, me);
        try {
          if (own === 'claim') await this.api.assign(issue.id, me.id);
          if (own !== 'theirs') await this.store.setCursor(ownerKey(task.id), me.id);
        } catch (e) {
          this.log(`[${this.p.id}] ${issue.identifier}: could not assign it to you: ${(e as Error).message}`); // next poll
        }
      }
      const started = await this.store.getCursor(this.labelKey(task.id));
      if (!started) {
        if (issue.labels.includes(this.cfg.label)) await this.store.setCursor(this.labelKey(task.id), this.cfg.label);
        continue;
      }
      if (issue.labels.includes(started)) continue;
      const t = await cancelTask(this.store, task, `Linear: the ${started} label was removed`);
      if (!t) continue;
      touch(t.id);
      await this.push(t, {
        comment: `The \`${started}\` label was removed from this issue, so Masna stopped the task. ` +
          'Anything it already pushed stays as it is. Add the label to a new issue to start again.',
      });
    }
  }

  /** Stops a task whose issue someone else now has. Their issue keeps the status it is in. */
  private async handOver(task: Task, touch: (id: number) => void): Promise<void> {
    const name = await this.myName();
    // Marked first, so nothing writing this task meanwhile moves their issue.
    await this.store.setCursor(handedKey(task.id), '1');
    const t = await cancelTask(this.store, task, 'Linear: the issue was given to someone else');
    if (!t) return this.store.setCursor(handedKey(task.id), '');
    touch(t.id);
    if (await this.store.getCursor(`linear:progress:${t.id}`)) await this.progress(t);
    await this.api.comment(
      t.linearId!,
      `${TASK_HEAD}\nThis issue is no longer assigned to ${name}, so ${name}'s Masna stopped its task. ` +
        'Anything it already pushed stays as it is, and the issue keeps its status.',
    );
  }

  private labelKey(taskId: number) {
    return `linear:label:${taskId}`;
  }

  private async hasStatus(name: string): Promise<boolean> {
    return (await this.teamStates()).some((s) => s.name === name);
  }

  /** Records a status the factory cannot correct and says so once per (task state, issue status). */
  private async noteOnce(task: Task, observed: string, text: string): Promise<Task> {
    await this.store.setCursor(this.stateKey(task.id), observed);
    const key = `linear:noted:${task.id}`;
    const mark = `${task.state}:${observed}`;
    if ((await this.store.getCursor(key)) !== mark) {
      await this.store.setCursor(key, mark);
      await this.api.comment(task.linearId!, `${TASK_HEAD}\n${text}`);
    }
    return task;
  }

  private planPendingKey(taskId: number) {
    return `linear:plan_pending:${taskId}`;
  }

  private async readCommands(task: Task, touch: (id: number) => void): Promise<number> {
    const key = `linear:comments:${task.id}`;
    const mark = await this.store.getCursor(key);
    if (!mark) return 0; // no plan posted yet: nothing to approve
    const all = (await this.api.comments(task.linearId!)).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    const at = all.findIndex((c) => c.id === mark);
    if (at < 0) return 0;
    let n = 0;
    let current = task;
    for (const c of all.slice(at + 1)) {
      const text = c.body.trim();
      const isCommand = !c.body.includes(TASK_MARKER) && /^\/(approve|revise)\b/i.test(text);
      // Read the policy before moving the cursor: if it fails, the command is kept for the next poll.
      const policy = isCommand ? await this.loadPolicy() : null;
      await this.store.setCursor(key, c.id);
      if (!policy) continue;
      const actor = { linearEmail: c.userEmail ?? undefined };
      const refused = await this.notYours(policy, current, actor);
      if (/^\/approve\b/i.test(text)) {
        n++;
        const r = refused ? { ok: false as const, reason: refused } : await approveTask(this.store, policy, current, actor, 'linear');
        if (r.ok) {
          current = r.task;
          touch(current.id);
          await this.push(current);
        } else await this.push(current, { comment: `Not approved: ${r.reason}.` });
      } else if (/^\/revise\b/i.test(text)) {
        n++;
        const notes = text.replace(/^\/revise\b\s*/i, '');
        const r = refused ? { ok: false as const, reason: refused } : await reviseTask(this.store, policy, current, notes, actor, 'linear');
        if (r.ok) {
          current = r.task;
          touch(current.id);
          await this.push(current);
        } else await this.push(current, { comment: `Plan not sent back: ${r.reason}.` });
      }
      if (current.state !== 'plan_review') break;
    }
    return n;
  }

  /**
   * Why this person's approval or notes do not count here, or null when they do: with only your
   * issues taken, that is you, or someone the policy names for the files the plan touches.
   */
  private async notYours(policy: Policy, task: Task, actor: Actor): Promise<string | null> {
    if (!this.onlyMine) return null;
    const me = await this.me();
    if (actor.linearEmail && actor.linearEmail.toLowerCase() === me.email.toLowerCase()) return null;
    const who = resolveActor(policy, actor);
    const need = requiredApprovers(policy, task.planFiles);
    if (who && need?.includes(who)) return null;
    return need ? `this plan needs approval from ${need.join(' or ')}` : `only ${await this.myName()}, whose Masna wrote this plan, can approve it or ask for changes`;
  }

  private stateKey(taskId: number) {
    return `linear:state:${taskId}`;
  }

  /** Writes the task's state (and optionally its plan or a note) to its Linear issue. */
  async push(task: Task, opts: { plan?: boolean; comment?: string; force?: boolean } = {}): Promise<void> {
    // A task from before the project switched to Linear has a board card instead.
    if (!task.linearId || isBoardCard(task.linearId)) return;
    if (await this.store.getCursor(handedKey(task.id))) return;
    const watermark = `linear:comments:${task.id}`;
    // A new plan is coming: commands written now must not approve it.
    if (task.state === 'planning' || task.state === 'new') await this.store.setCursor(watermark, '');
    if (opts.plan && task.plan) {
      await this.store.setCursor(watermark, '');
      await this.store.setCursor(this.planPendingKey(task.id), task.planHash ?? 'plan');
      let need: string[] | null | undefined;
      try {
        need = requiredApprovers(await this.loadPolicy(), task.planFiles);
      } catch {
        need = undefined;
      }
      const files = task.planFiles.length ? `Files it expects to touch: ${task.planFiles.map((f) => `\`${f}\``).join(', ')}\n\n` : '';
      const anyone = this.onlyMine ? `Needs approval from ${await this.myName()}.` : 'Anyone on the team can approve.';
      const id = await this.api.comment(
        task.linearId,
        `${TASK_HEAD}\n**Plan for approval**\n\n${task.plan}\n\n---\n${files}` +
          `${need === undefined ? 'The approver list could not be read from the policy right now.' : need ? `Needs approval from: ${need.join(', ')}.` : anyone} ` +
          'Reply `/approve` to start building, or `/revise <what to change>` for a new plan.',
      );
      await this.store.setCursor(watermark, id);
      await this.store.setCursor(this.planPendingKey(task.id), '');
    }
    const name = this.cfg.states[task.state];
    const st = (await this.teamStates()).find((s) => s.name === name);
    const last = await this.store.getCursor(this.stateKey(task.id));
    const leave = CLOSED.includes(task.state) && (await this.store.getCursor(keepStatusKey(task.id)));
    if (leave) {
      // Cancelled with "keep the status": where the issue sits is the person's.
    } else if (st && (last !== name || opts.force)) {
      await this.api.setState(task.linearId, st.id);
      await this.store.setCursor(this.stateKey(task.id), name);
    } else if (!st) {
      const missKey = `linear:missing:${task.id}`;
      if ((await this.store.getCursor(missKey)) !== task.state) {
        await this.api.comment(task.linearId, `${TASK_HEAD}\nMasna status: ${STATE_WORDS[task.state]} (this team has no "${name}" status).`);
        await this.store.setCursor(missKey, task.state);
      }
    }
    if (!leave) await this.moveSubIssues(task);
    if (!['new', 'planning', 'plan_review'].includes(task.state)) await this.progress(task);
    if (task.prUrl && !(await this.store.getCursor(`linear:pr:${task.id}`))) {
      await this.api.attachUrl(task.linearId, task.prUrl, `Pull request #${task.prNumber}`);
      await this.store.setCursor(`linear:pr:${task.id}`, task.prUrl);
    }
    if (opts.comment) await this.api.comment(task.linearId, `${TASK_HEAD}\n${opts.comment}`);
  }

  private async progress(task: Task): Promise<void> {
    const lines = [TASK_HEAD, `**Masna status:** ${STATE_WORDS[task.state]}`];
    if (task.approvedVia === 'workflow') lines.push('Plan started without waiting for approval: low risk, and the workflow allows it.');
    else if (task.approvedBy) lines.push(`Plan approved by ${publicName(task.approvedBy)} (${task.approvedVia}).`);
    if (task.fixRounds) lines.push(`Fix rounds: ${task.fixRounds} of ${task.fixGrant}.`);
    if (task.stuckReason) lines.push(`Needs a person: ${task.stuckReason}`);
    if (task.prUrl) lines.push(`Pull request: ${task.prUrl}`);
    const body = lines.join('\n');
    const key = `linear:progress:${task.id}`;
    const existing = await this.store.getCursor(key);
    if (existing) await this.api.editComment(existing, body);
    else await this.store.setCursor(key, await this.api.comment(task.linearId!, body));
  }

  /** A task created on the dashboard gets its Linear issue right away. */
  async createFor(task: Task): Promise<Task> {
    if (task.linearId) return task;
    const errKey = linkErrorKey(task.id);
    let issue: LinearIssue;
    try {
      issue = await this.api.createIssue(this.cfg.team, this.cfg.label, task.title, task.body, this.cfg.project, (await this.me()).id);
    } catch (e) {
      // Shown on the task page; the next poll tries again.
      await this.store.setCursor(errKey, (e as Error).message.slice(0, 300));
      throw e;
    }
    await this.store.setCursor(errKey, '');
    await this.store.setCursor(this.stateKey(task.id), issue.state);
    await this.store.setCursor(this.labelKey(task.id), this.cfg.label);
    if (this.onlyMine) await this.store.setCursor(ownerKey(task.id), (await this.me()).id);
    const t = await this.store.update(task.id, { linearId: issue.id, linearKey: issue.identifier, linearUrl: issue.url }, {
      type: 'task.linked',
      payload: { linear: issue.identifier },
    });
    this.log(`[${this.p.id}] task ${task.num} linked to ${issue.identifier}`);
    return t ?? task;
  }
}
