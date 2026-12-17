// Two-way sync between factory tasks and Linear issues.
//
// Linear owns the title and description; the factory owns the pipeline state.
// pull() brings issues, commands (/approve, /revise) and hand-made status moves
// in; push() writes the task's state, plan, progress and PR link out. A status
// move the factory cannot accept is moved back with a comment saying why, so
// the two sides never disagree silently.

import { workflowOf, type ProjectConfig } from '../config.ts';
import type { Policy } from '../policy.ts';
import { approveTask, cancelTask, closeTaskDone, reviseTask } from '../tasks/actions.ts';
import { requiredApprovers } from '../tasks/approvals.ts';
import { hashText, type TaskStore } from '../tasks/store.ts';
import type { Task, TaskState } from '../tasks/types.ts';
import type { LinearApi, LinearIssue } from './client.ts';

export const TASK_MARKER = '<!-- software-factory:task -->';

const CLOSED: TaskState[] = ['done', 'cancelled'];
const STATE_WORDS: Record<TaskState, string> = {
  new: 'queued', planning: 'writing a plan', plan_review: 'waiting for plan approval', approved: 'approved, waiting to build',
  building: 'building', reviewing: 'reviewing the change', fixing: 'fixing review findings', pr_open: 'pull request open',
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

  private async teamStates() {
    this.statesCache ??= await this.api.teamStates(this.cfg.team);
    return this.statesCache;
  }

  async pull(): Promise<PullResult> {
    const out: PullResult = { created: 0, updated: 0, commands: 0, touched: [] };
    const touch = (id: number) => out.touched.includes(id) || out.touched.push(id);
    const cursorKey = `linear:issues:${this.p.id}`;
    const issues = await this.api.listIssues(this.cfg.team, this.cfg.label, await this.store.getCursor(cursorKey), this.cfg.project);
    issues.sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : 1));

    for (const issue of issues) {
      let task = await this.store.byLinearId(issue.id);
      if (!task) {
        if (issue.state === this.cfg.states.done || issue.state === this.cfg.states.cancelled) continue;
        const workflow = workflowOf(this.p);
        if (!workflow.settings.buildTasks) continue; // this workflow does not build tasks
        task = await this.store.create({
          project: this.p.id, source: 'linear', title: issue.title, body: issue.description,
          linearId: issue.id, linearKey: issue.identifier, linearUrl: issue.url, workflow,
        });
        await this.store.setCursor(this.stateKey(task.id), issue.state);
        out.created++;
        touch(task.id);
        continue;
      }
      if (CLOSED.includes(task.state)) continue;
      task = await this.syncContent(task, issue, touch, out);
      task = await this.syncStatus(task, issue, touch);
    }
    if (issues.length) await this.store.setCursor(cursorKey, issues[issues.length - 1].updatedAt);

    // Commands are read for every task waiting on a person, even if its issue did not show as updated.
    for (const task of (await this.store.list(this.p.id)).filter((t) => t.state === 'plan_review' && t.linearId)) {
      const pending = await this.store.getCursor(this.planPendingKey(task.id));
      if (pending && pending === (task.planHash ?? 'plan')) await this.push(task, { plan: true });
      out.commands += await this.readCommands(task, touch);
    }
    return out;
  }

  private async syncContent(task: Task, issue: LinearIssue, touch: (id: number) => void, out: PullResult): Promise<Task> {
    if (task.title === issue.title && task.body === issue.description) return task;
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
        await this.push(t, { comment: 'The description changed after the plan was written, so the factory is writing a new plan.' });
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
      const r = await approveTask(this.store, await this.loadPolicy(), task, { linearEmail: move?.actorEmail ?? undefined }, 'linear');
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
      return this.noteOnce(task, issue.state, `${who} moved this to ${issue.state}. The factory still has the task as ${STATE_WORDS[task.state]}; this team has no "${expected}" status to show that.`);
    }
    await this.push(task, {
      force: true,
      comment: `${who} moved this to ${issue.state}, so the factory moved it back to ${expected}: the task is ${STATE_WORDS[task.state]}. ` +
        `To steer it, reply /approve or /revise <notes> while the plan waits, or move it to ${this.cfg.states.cancelled} to stop it.`,
    });
    return task;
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
      await this.api.comment(task.linearId!, `${TASK_MARKER}\n${text}`);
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
      if (/^\/approve\b/i.test(text)) {
        n++;
        const r = await approveTask(this.store, policy, current, actor, 'linear');
        if (r.ok) {
          current = r.task;
          touch(current.id);
          await this.push(current);
        } else await this.push(current, { comment: `Not approved: ${r.reason}.` });
      } else if (/^\/revise\b/i.test(text)) {
        n++;
        const notes = text.replace(/^\/revise\b\s*/i, '');
        const r = await reviseTask(this.store, policy, current, notes, actor, 'linear');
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

  private stateKey(taskId: number) {
    return `linear:state:${taskId}`;
  }

  /** Writes the task's state (and optionally its plan or a note) to its Linear issue. */
  async push(task: Task, opts: { plan?: boolean; comment?: string; force?: boolean } = {}): Promise<void> {
    if (!task.linearId) return;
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
      const id = await this.api.comment(
        task.linearId,
        `${TASK_MARKER}\n**Plan for approval**\n\n${task.plan}\n\n---\n${files}` +
          `${need === undefined ? 'The approver list could not be read from the policy right now.' : need ? `Needs approval from: ${need.join(', ')}.` : 'Anyone on the team can approve.'} ` +
          'Reply `/approve` to start building, or `/revise <what to change>` for a new plan.',
      );
      await this.store.setCursor(watermark, id);
      await this.store.setCursor(this.planPendingKey(task.id), '');
    }
    const name = this.cfg.states[task.state];
    const st = (await this.teamStates()).find((s) => s.name === name);
    const last = await this.store.getCursor(this.stateKey(task.id));
    if (st && (last !== name || opts.force)) {
      await this.api.setState(task.linearId, st.id);
      await this.store.setCursor(this.stateKey(task.id), name);
    } else if (!st) {
      const missKey = `linear:missing:${task.id}`;
      if ((await this.store.getCursor(missKey)) !== task.state) {
        await this.api.comment(task.linearId, `${TASK_MARKER}\nFactory status: ${STATE_WORDS[task.state]} (this team has no "${name}" status).`);
        await this.store.setCursor(missKey, task.state);
      }
    }
    if (!['new', 'planning', 'plan_review'].includes(task.state)) await this.progress(task);
    if (task.prUrl && !(await this.store.getCursor(`linear:pr:${task.id}`))) {
      await this.api.attachUrl(task.linearId, task.prUrl, `Pull request #${task.prNumber}`);
      await this.store.setCursor(`linear:pr:${task.id}`, task.prUrl);
    }
    if (opts.comment) await this.api.comment(task.linearId, `${TASK_MARKER}\n${opts.comment}`);
  }

  private async progress(task: Task): Promise<void> {
    const lines = [`${TASK_MARKER}`, `**Factory status:** ${STATE_WORDS[task.state]}`];
    if (task.approvedVia === 'workflow') lines.push('Plan started without waiting for approval: low risk, and the workflow allows it.');
    else if (task.approvedBy) lines.push(`Plan approved by ${task.approvedBy} (${task.approvedVia}).`);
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
    const issue = await this.api.createIssue(this.cfg.team, this.cfg.label, task.title, task.body, this.cfg.project);
    await this.store.setCursor(this.stateKey(task.id), issue.state);
    const t = await this.store.update(task.id, { linearId: issue.id, linearKey: issue.identifier, linearUrl: issue.url }, {
      type: 'task.linked',
      payload: { linear: issue.identifier },
    });
    this.log(`[${this.p.id}] task ${task.id} linked to ${issue.identifier}`);
    return t ?? task;
  }
}
