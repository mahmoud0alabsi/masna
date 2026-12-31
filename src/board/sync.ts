// Two-way sync between factory tasks and the cards of a GitHub Projects board.
//
// The board owns the title and description; the factory owns the pipeline state.
// pull() brings in cards moved to the pickup column and hand-made moves; push()
// moves the card to the task's column. Draft cards have no comments, so their
// status, stop reason and PR link go in a block at the end of the card's text.
// Nothing GitHub offers says reliably who moved a card, so a move counts as made
// by the person whose token Masna uses: the board's owner.

import { workflowOf, type ProjectConfig } from '../config.ts';
import type { Policy } from '../policy.ts';
import { approveTask, cancelTask, closeTaskDone, keepStatusKey } from '../tasks/actions.ts';
import { publicName } from '../tasks/approvals.ts';
import { hashText, type TaskStore } from '../tasks/store.ts';
import { isBoardCard, type Task, type TaskState } from '../tasks/types.ts';
import type { Board, BoardApi, BoardItem, RateLimit } from './client.ts';

export const CARD_MARKER = '<!-- masna:card -->';

/** Where the last failure to add a dashboard task's card is kept, for the task page. */
export const boardErrorKey = (taskId: number) => `board:link_error:${taskId}`;

/** Set on a task whose text someone else wrote: its plan never starts without a person. */
export const needsPersonKey = (taskId: number) => `task:needs_person:${taskId}`;

const CLOSED: TaskState[] = ['done', 'cancelled'];
const STATE_WORDS: Record<TaskState, string> = {
  new: 'queued', planning: 'writing a plan', plan_review: 'waiting for plan approval', approved: 'approved, waiting to build',
  building: 'building', test_review: 'waiting for you to check its tests', reviewing: 'reviewing the change', fixing: 'fixing review findings', pr_open: 'pull request open',
  done: 'done', cancelled: 'cancelled', stuck: 'stuck: needs a person',
};

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/** A card's text without the block Masna keeps at its end. */
export const cardText = (body: string): string => body.replace(/\r\n/g, '\n').split(CARD_MARKER)[0].trimEnd();

export interface PullResult {
  created: number;
  updated: number;
  commands: number;
  /** Tasks whose state or content changed, for the caller to advance. */
  touched: number[];
}

export class BoardSync {
  private p: ProjectConfig;
  private store: TaskStore;
  private api: BoardApi;
  private loadPolicy: () => Promise<Policy>;
  private log: (m: string) => void;
  private cache: Board | null = null;

  constructor(p: ProjectConfig, store: TaskStore, api: BoardApi, loadPolicy: () => Promise<Policy>, log: (m: string) => void) {
    if (!p.board) throw new Error(`project ${p.id} has no board settings`);
    this.p = p;
    this.store = store;
    this.api = api;
    this.loadPolicy = loadPolicy;
    this.log = log;
  }

  private get states() {
    return this.p.board!.states;
  }

  private async board(): Promise<Board> {
    this.cache ??= await this.api.board();
    return this.cache;
  }

  limit(): RateLimit | null {
    return this.api.limit?.() ?? null;
  }

  async pull(): Promise<PullResult> {
    const out: PullResult = { created: 0, updated: 0, commands: 0, touched: [] };
    const touch = (id: number) => out.touched.includes(id) || out.touched.push(id);
    this.cache = null; // columns added or renamed since the last check
    const board = await this.board();
    await this.linkUnlinked();
    const items = await this.api.items(board.id);
    const seen = new Set<string>();

    for (const item of items) {
      seen.add(item.id);
      let task = await this.store.byLinearId(item.id);
      if (!task) {
        const t = await this.take(item);
        if (t) {
          out.created++;
          touch(t.id);
        }
        continue;
      }
      if (task.project !== this.p.id) continue;
      if (CLOSED.includes(task.state)) {
        const again = await this.restarted(task, item);
        if (again) {
          out.created++;
          touch(again.id);
        } else await this.closedCardMoved(task, item);
        continue;
      }
      if (item.archived) {
        const t = await cancelTask(this.store, task, 'GitHub board: the card was archived');
        if (t) touch(t.id);
        continue;
      }
      if (item.kind === 'redacted') continue; // not readable right now: never act on a guess
      task = await this.syncContent(task, item, touch, out);
      await this.syncStatus(task, item, touch);
    }

    for (const task of await this.store.list(this.p.id)) {
      if (!isBoardCard(task.linearId) || CLOSED.includes(task.state)) continue;
      // Removed from the board or unreadable: say so once, and leave the task alone.
      if (!seen.has(task.linearId!)) await this.logOnce(`board:gone:${task.id}`, 'gone', `[${this.p.id}] task ${task.num}: its card is not on the board any more; cancel the task here if you removed it on purpose`);
      // A plan that could not be shown on the board when it was written.
      else if (task.state === 'plan_review' && (await this.store.getCursor(this.shownKey(task.id))) !== (task.planHash ?? 'plan')) await this.push(task, { plan: true });
    }
    return out;
  }

  /** A card in the pickup column becomes a task: a draft card, or an issue of this project's repository. */
  private async take(item: BoardItem): Promise<Task | null> {
    if (item.archived || !same(item.status, this.states.new)) return null;
    if (item.kind === 'redacted') {
      await this.logOnce(`board:redacted:${this.p.id}:${item.id}`, 'redacted', `a card in "${this.states.new}" cannot be read with this token (an issue in a private repository?); turn it into a draft card`);
      return null;
    }
    if (item.kind === 'other' || (item.issue && !same(item.issue.repo, this.p.repo))) return null;
    const workflow = workflowOf(this.p);
    if (!workflow.settings.buildTasks) return null;
    const task = await this.store.create({
      project: this.p.id, source: 'github', title: item.title, body: cardText(item.body),
      linearId: item.id, ...(item.issue ? { linearKey: `GH-${item.issue.number}` } : {}), linearUrl: item.url, workflow,
    });
    if (item.issue && !same(item.issue.author, await this.api.viewer())) {
      await this.store.setCursor(needsPersonKey(task.id), `the issue was written by ${item.issue.author || 'someone else'}`);
    }
    await this.store.setCursor(this.stateKey(task.id), item.status ?? '');
    return task;
  }

  private async syncContent(task: Task, item: BoardItem, touch: (id: number) => void, out: PullResult): Promise<Task> {
    const body = cardText(item.body);
    if (task.title === item.title && cardText(task.body) === body) return task;
    // Someone else's issue, edited after you approved its plan: the build keeps the text you approved it with.
    if (!['new', 'planning', 'plan_review', 'approved'].includes(task.state) && (await this.store.getCursor(needsPersonKey(task.id)))) return task;
    const bodyHash = hashText(body);
    let t = (await this.store.update(task.id, { title: item.title, body, bodyHash }, { type: 'task.synced', payload: { from: 'github' } })) ?? task;
    out.updated++;
    touch(t.id);
    if (cardText(task.body) !== body && t.planBodyHash && t.planBodyHash !== bodyHash && ['plan_review', 'approved'].includes(t.state)) {
      const r = await this.store.transition(t.id, ['plan_review', 'approved'], 'planning', { attempts: 0, approvedBy: null, approvedVia: null }, {
        type: 'task.plan_stale',
        payload: { reason: 'the card changed after the plan was written' },
      });
      if (r) {
        t = r;
        await this.push(t, { comment: 'The card changed after the plan was written, so Masna is writing a new plan.' });
      }
    }
    return t;
  }

  private async syncStatus(task: Task, item: BoardItem, touch: (id: number) => void): Promise<void> {
    const expected = this.states[task.state];
    if (same(item.status, expected)) {
      await this.store.setCursor(this.stateKey(task.id), expected);
      return;
    }
    if (same(item.status, await this.store.getCursor(this.stateKey(task.id)))) {
      // Not a person's move: the factory's own last write is simply behind the task.
      await this.push(task);
      return;
    }
    // The list of cards may be older than the factory's last move: read this card again before calling it a person's.
    const now = await this.api.item(item.id);
    if (!now || same(now.status, expected) || same(now.status, await this.store.getCursor(this.stateKey(task.id)))) return;
    item = now;
    const who = await this.api.viewer();
    touch(task.id);
    if (same(item.status, this.states.cancelled)) {
      await cancelTask(this.store, task, who);
      await this.store.setCursor(this.stateKey(task.id), item.status ?? '');
      return;
    }
    if (same(item.status, this.states.done)) {
      await closeTaskDone(this.store, task, who);
      await this.store.setCursor(this.stateKey(task.id), item.status ?? '');
      return;
    }
    let why: string | null = null;
    if (same(item.status, this.states.approved) && task.state === 'plan_review') {
      // A move made before the plan was ready approves nothing.
      if ((await this.store.getCursor(this.shownKey(task.id))) === (task.planHash ?? 'plan')) {
        const r = await approveTask(this.store, await this.loadPolicy(), task, { github: who }, 'github');
        if (r.ok) {
          await this.store.setCursor(this.stateKey(task.id), item.status ?? '');
          await this.push(r.task);
          return;
        }
        why = `Not approved: ${r.reason}.`;
      }
    }
    const moved = `${publicName(who)} moved this to ${item.status ?? 'no column'}`;
    if (!(await this.column(expected))) {
      // The board has no column to move it back to: note it once, never on every check.
      await this.store.setCursor(this.stateKey(task.id), item.status ?? '');
      await this.push(task, { comment: why ?? `${moved}. Masna still has the task as ${STATE_WORDS[task.state]}; the board has no "${expected}" column to show that.` });
      return;
    }
    await this.push(task, { force: true, comment: why ?? `${moved}, so Masna moved it back to ${expected}: the task is ${STATE_WORDS[task.state]}. Move it to ${this.states.cancelled} to stop it.` });
  }

  /**
   * When the project asks for it, a finished card moved from Done or Canceled back to the pickup column
   * starts a new task. The old one keeps its history and lets go of the card.
   */
  private async restarted(task: Task, item: BoardItem): Promise<Task | null> {
    if (!this.p.board!.restartReopened || item.archived || item.kind === 'redacted' || !workflowOf(this.p).settings.buildTasks) return null;
    const closed = (s: string | null | undefined) => same(s, this.states.done) || same(s, this.states.cancelled);
    if (closed(item.status)) {
      await this.store.setCursor(this.stateKey(task.id), item.status!);
      return null;
    }
    if (!same(item.status, this.states.new) || !closed(await this.store.getCursor(this.stateKey(task.id)))) return null;
    // The list of cards may be older than the factory's last move: read this card again.
    const now = await this.api.item(item.id);
    if (!now || !same(now.status, this.states.new)) return null;
    await this.store.update(task.id, { linearId: null }, { type: 'task.reopened', payload: { from: 'github', status: now.status } });
    return this.take(now);
  }

  /** A person moved the card of a finished task to an open column: finished work is not restarted. */
  private async closedCardMoved(task: Task, item: BoardItem): Promise<void> {
    if (item.archived || same(item.status, this.states.done) || same(item.status, this.states.cancelled)) return;
    if (same(item.status, await this.store.getCursor(this.stateKey(task.id)))) return;
    await this.store.setCursor(this.stateKey(task.id), item.status ?? '');
    await this.push(task, { noMove: true, comment: `This task is already ${STATE_WORDS[task.state]} in Masna, so moving the card does not start it again. To build more, ${this.p.board!.restartReopened ? `move it to ${this.states.new}` : `add a new card to ${this.states.new}`}.` });
  }

  /** Dashboard tasks whose card could not be added yet get another try on every check. */
  private async linkUnlinked(): Promise<void> {
    // A task still in 'new' is linked by the pipeline as it starts; trying here too could make two cards.
    const waiting = (await this.store.list(this.p.id)).filter((t) => t.source === 'dashboard' && !t.linearId && t.state !== 'new' && !CLOSED.includes(t.state));
    for (const t of waiting) {
      const before = await this.store.getCursor(boardErrorKey(t.id));
      try {
        await this.createFor(t);
      } catch (e) {
        if ((e as Error).message.slice(0, 300) !== before) this.log(`[${this.p.id}] task ${t.num}: could not add the board card: ${(e as Error).message}`);
      }
    }
  }

  /** A task created on the dashboard gets its draft card right away. */
  async createFor(task: Task): Promise<Task> {
    if (task.linearId) return task;
    const errKey = boardErrorKey(task.id);
    let item: BoardItem;
    try {
      item = await this.api.addDraft((await this.board()).id, task.title, task.body);
    } catch (e) {
      // Shown on the task page; the next check tries again.
      await this.store.setCursor(errKey, (e as Error).message.slice(0, 300));
      throw e;
    }
    await this.store.setCursor(errKey, '');
    // Linked before it is moved into the pickup column, so a check running now does not take the card as new work.
    const t = (await this.store.update(task.id, { linearId: item.id, linearUrl: item.url }, { type: 'task.linked', payload: { board: true } })) ?? task;
    this.log(`[${this.p.id}] task ${task.num} added to the board`);
    await this.push(t, { force: true });
    return t;
  }

  /** Moves the task's card to its column and, on a draft card, rewrites Masna's block. */
  async push(task: Task, opts: { plan?: boolean; comment?: string; force?: boolean; noMove?: boolean } = {}): Promise<void> {
    if (!isBoardCard(task.linearId)) return;
    const name = this.states[task.state];
    // Cancelled with "keep the status": where the card sits is the person's.
    const leave = CLOSED.includes(task.state) && Boolean(await this.store.getCursor(keepStatusKey(task.id)));
    if (!opts.noMove && !leave) {
      const col = await this.column(name);
      const last = await this.store.getCursor(this.stateKey(task.id));
      if (col && (opts.force || !same(last, name))) {
        const board = await this.board();
        await this.api.setStatus(board.id, task.linearId!, board.statusFieldId, col.id);
        await this.store.setCursor(this.stateKey(task.id), name);
      } else if (!col) {
        await this.logOnce(`board:missing:${task.id}`, task.state, `[${this.p.id}] task ${task.num}: the board has no "${name}" column, so its card stays where it is`);
      }
    }
    if (opts.plan) await this.store.setCursor(this.shownKey(task.id), task.planHash ?? 'plan');
    await this.writeBlock(task, opts.comment);
  }

  private async column(name: string): Promise<{ id: string; name: string } | undefined> {
    return (await this.board()).columns.find((c) => same(c.name, name));
  }

  private async writeBlock(task: Task, comment?: string): Promise<void> {
    const noteKey = `board:note:${task.id}`;
    if (comment) await this.store.setCursor(noteKey, JSON.stringify({ state: task.state, text: comment }));
    const saved = await this.store.getCursor(noteKey);
    const note = saved ? (JSON.parse(saved) as { state: TaskState; text: string }) : null;

    const lines = [CARD_MARKER, '---', `**Masna status:** ${STATE_WORDS[task.state]}`];
    if (task.state === 'plan_review') lines.push(`Read the plan in Masna, then approve it there or move this card to ${this.states.approved}.`);
    if (task.approvedVia === 'workflow') lines.push('Plan started without waiting for approval: low risk, and the workflow allows it.');
    else if (task.approvedBy) lines.push(`Plan approved by ${publicName(task.approvedBy)}.`);
    if (task.stuckReason) lines.push(`Needs a person: ${task.stuckReason}`);
    if (task.prUrl) lines.push(`Pull request: ${task.prUrl}`);
    // A note stands while the task stays where it was when the note was made.
    if (note && note.state === task.state) lines.push(note.text);
    const block = lines.join('\n');

    const key = `board:block:${task.id}`;
    const hash = hashText(block);
    if ((await this.store.getCursor(key)) === hash) return;
    const item = await this.api.item(task.linearId!);
    if (!item?.draftId) {
      // An issue card: its text is the issue's, which Masna does not edit.
      if (comment) this.log(`[${this.p.id}] task ${task.num}: ${comment}`);
    } else {
      const text = cardText(item.body);
      await this.api.editDraft(item.draftId, text ? `${text}\n\n${block}` : block);
    }
    await this.store.setCursor(key, hash);
  }

  private async logOnce(key: string, mark: string, text: string): Promise<void> {
    if ((await this.store.getCursor(key)) === mark) return;
    await this.store.setCursor(key, mark);
    this.log(`[${this.p.id}] ${text}`);
  }

  private shownKey(taskId: number) {
    return `board:shown:${taskId}`;
  }

  private stateKey(taskId: number) {
    return `board:state:${taskId}`;
  }
}
