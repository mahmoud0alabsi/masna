// Durable task records on top of the ledger's database. Every state change is
// a conditional UPDATE (only from the expected state) plus a hash-chained event
// in the same transaction, so two workers can never advance a task twice.

import crypto from 'node:crypto';
import type { Db } from '../db.ts';
import { LimitStore, type LimitReading } from '../limits.ts';
import { SpendStore } from '../cost/spend.ts';
import { CHAIN_LOCK, type Ledger } from '../ledger.ts';
import { PRESET_SETTINGS, resolveWorkflow, type ResolvedWorkflow } from '../workflow/workflow.ts';
import { findingKey, restingKey } from './asks.ts';
import { IN_FLIGHT_STATES, type AgentRun, type Finding, type Task, type TaskExtras, type TaskState } from './types.ts';

/** The workflow a task runs under, fixed when it was created. */
export type TaskWorkflow = Pick<ResolvedWorkflow, 'preset' | 'settings' | 'hash'>;

export const hashText = (s: string): string => crypto.createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();

/** Task field → column, with JSON fields marked. */
const COLS: Record<string, [string, 'json' | 'num' | 'str']> = {
  project: ['project', 'str'], source: ['source', 'str'], linearId: ['linear_id', 'str'], linearKey: ['linear_key', 'str'],
  linearUrl: ['linear_url', 'str'], title: ['title', 'str'], body: ['body', 'str'], bodyHash: ['body_hash', 'str'],
  state: ['state', 'str'], resumeState: ['resume_state', 'str'], stuckReason: ['stuck_reason', 'str'], plan: ['plan', 'str'],
  planHash: ['plan_hash', 'str'], planFiles: ['plan_files', 'json'], planBodyHash: ['plan_body_hash', 'str'],
  approvedBy: ['approved_by', 'str'], approvedVia: ['approved_via', 'str'], reviseNotes: ['revise_notes', 'str'],
  fixRounds: ['fix_rounds', 'num'], fixGrant: ['fix_grant', 'num'], findings: ['findings', 'json'], branch: ['branch', 'str'],
  prNumber: ['pr_number', 'num'], prUrl: ['pr_url', 'str'], attempts: ['attempts', 'num'],
};

function toRow(patch: Partial<Task>): [string[], unknown[]] {
  const cols: string[] = [];
  const vals: unknown[] = [];
  for (const [k, v] of Object.entries(patch)) {
    const c = COLS[k];
    if (!c || v === undefined) continue;
    cols.push(c[0]);
    vals.push(c[1] === 'json' ? JSON.stringify(v) : v);
  }
  return [cols, vals];
}

function toTask(r: any): Task {
  const out: any = { id: Number(r.id), num: Number(r.num ?? r.id), createdAt: r.created_at, updatedAt: r.updated_at };
  for (const [k, [col, kind]] of Object.entries(COLS)) {
    const v = r[col];
    out[k] = v === null || v === undefined ? null : kind === 'json' ? JSON.parse(v) : kind === 'num' ? Number(v) : v;
  }
  return out as Task;
}

export interface NewTask {
  project: string;
  source: Task['source'];
  title: string;
  body: string;
  linearId?: string;
  linearKey?: string;
  linearUrl?: string;
  /** The project's workflow when the task is created (default Standard). The task keeps it to the end. */
  workflow?: TaskWorkflow;
}

export class TaskStore {
  readonly ledger: Ledger;
  readonly db: Db;

  constructor(ledger: Ledger) {
    this.ledger = ledger;
    this.db = ledger.db;
  }

  async extras(taskId: number): Promise<TaskExtras> {
    const r = (await this.db.query<any>('SELECT * FROM task_extras WHERE task_id = $1', [taskId]))[0];
    return r
      ? { planSteps: JSON.parse(r.plan_steps), planPages: JSON.parse(r.plan_pages), deviations: JSON.parse(r.deviations) }
      : { planSteps: [], planPages: [], deviations: [] };
  }

  async setExtras(taskId: number, patch: Partial<TaskExtras>): Promise<void> {
    const x = { ...(await this.extras(taskId)), ...patch };
    await this.db.query(
      `INSERT INTO task_extras (task_id, plan_steps, plan_pages, deviations) VALUES ($1, $2, $3, $4)
       ON CONFLICT (task_id) DO UPDATE SET plan_steps = excluded.plan_steps, plan_pages = excluded.plan_pages, deviations = excluded.deviations`,
      [taskId, JSON.stringify(x.planSteps), JSON.stringify(x.planPages), JSON.stringify(x.deviations)],
    );
  }

  /** The workflow a task runs under. Tasks from before workflows existed ran Standard. */
  async workflow(taskId: number): Promise<TaskWorkflow> {
    const r = (await this.db.query<any>('SELECT preset, hash, settings FROM task_workflow WHERE task_id = $1', [taskId]))[0];
    if (!r) {
      const std = resolveWorkflow(undefined);
      return { preset: std.preset, settings: std.settings, hash: std.hash };
    }
    // A setting added after the task started takes its preset's value (the hash stays the recorded one).
    // Tests are never locked or guarded mid-task: a task from before these settings keeps running without them.
    return { preset: r.preset, hash: r.hash, settings: { ...(PRESET_SETTINGS[r.preset as keyof typeof PRESET_SETTINGS] ?? PRESET_SETTINGS.standard), testFirst: 'off', testApproval: false, guardTests: false, specialistsEveryRound: false, ...JSON.parse(r.settings) } };
  }

  async create(t: NewTask): Promise<Task> {
    const wf: TaskWorkflow = t.workflow ?? resolveWorkflow(undefined);
    return this.db.transaction(async (tx) => {
      const ts = now();
      const [cols, vals] = toRow({
        project: t.project, source: t.source, linearId: t.linearId ?? null, linearKey: t.linearKey ?? null,
        linearUrl: t.linearUrl ?? null, title: t.title, body: t.body, bodyHash: hashText(t.body), state: 'new',
        planFiles: [], fixRounds: 0, fixGrant: wf.settings.fixRounds, findings: [], attempts: 0,
      });
      // The chain lock is held, so two new tasks cannot take the same number.
      const last = (await tx.query<{ n: number | null }>('SELECT MAX(num) AS n FROM tasks WHERE project = $1', [t.project]))[0];
      cols.push('num');
      vals.push(Number(last?.n ?? 0) + 1);
      const ph = [...vals, ts, ts].map((_, i) => `$${i + 1}`).join(', ');
      const rows = await tx.query(`INSERT INTO tasks (${[...cols, 'created_at', 'updated_at'].join(', ')}) VALUES (${ph}) RETURNING *`, [...vals, ts, ts]);
      const task = toTask(rows[0]);
      await tx.query('INSERT INTO task_workflow (task_id, preset, hash, settings) VALUES ($1, $2, $3, $4)', [task.id, wf.preset, wf.hash, JSON.stringify(wf.settings)]);
      await this.ledger.appendEvent(tx, t.project, 'task.created', {
        task: task.id, source: t.source, title: t.title, linear: t.linearKey ?? null, workflow: wf.preset, workflow_hash: wf.hash,
      });
      return task;
    }, CHAIN_LOCK);
  }

  /** Tasks of a project that are still on their way to a PR: they hold the project's workflow in place. */
  async inFlight(project: string): Promise<Task[]> {
    // Reviews of your own PRs build nothing and keep their own workflow: they do not hold a change back.
    return (await this.list(project)).filter((t) => IN_FLIGHT_STATES.includes(t.state) && t.source !== 'pr');
  }

  async get(id: number): Promise<Task | null> {
    const r = (await this.db.query('SELECT * FROM tasks WHERE id = $1', [id]))[0];
    return r ? toTask(r) : null;
  }

  async byNumber(project: string, num: number): Promise<Task | null> {
    const r = (await this.db.query('SELECT * FROM tasks WHERE project = $1 AND num = $2', [project, num]))[0];
    return r ? toTask(r) : null;
  }

  async byLinearId(linearId: string): Promise<Task | null> {
    const r = (await this.db.query('SELECT * FROM tasks WHERE linear_id = $1', [linearId]))[0];
    return r ? toTask(r) : null;
  }

  async list(project?: string): Promise<Task[]> {
    const rows = project
      ? await this.db.query('SELECT * FROM tasks WHERE project = $1 ORDER BY id DESC', [project])
      : await this.db.query('SELECT * FROM tasks ORDER BY id DESC');
    return rows.map(toTask);
  }

  /**
   * Moves a task to `to` only if it is currently in one of `from`. Returns the updated
   * task, or null when another worker (or a person) already moved it.
   */
  async transition(
    id: number,
    from: TaskState[],
    to: TaskState,
    patch: Partial<Task>,
    event: { type: string; payload?: Record<string, unknown> },
  ): Promise<Task | null> {
    return this.db.transaction(async (tx) => {
      const [cols, vals] = toRow({ ...patch, state: to });
      const sets = cols.map((c, i) => `${c} = $${i + 1}`);
      const n = vals.length;
      const inList = from.map((_, i) => `$${n + 3 + i}`).join(', ');
      const rows = await tx.query(
        `UPDATE tasks SET ${sets.join(', ')}, updated_at = $${n + 1} WHERE id = $${n + 2} AND state IN (${inList}) RETURNING *`,
        [...vals, now(), id, ...from],
      );
      if (!rows.length) return null;
      const task = toTask(rows[0]);
      await this.ledger.appendEvent(tx, task.project, event.type, { task: id, state: to, ...(event.payload ?? {}) });
      // A list written after a review, a new plan or an accept is the whole list: nothing waits beside it.
      if (patch.findings && from.some((s) => s === 'reviewing' || s === 'planning' || s === 'stuck')) await tx.query('DELETE FROM cursors WHERE key = $1', [restingKey(id)]);
      return task;
    }, CHAIN_LOCK);
  }

  /** Updates fields that are not the state (e.g. title/body synced from Linear). */
  async update(id: number, patch: Partial<Task>, event?: { type: string; payload?: Record<string, unknown> }): Promise<Task | null> {
    const { state: _ignored, ...rest } = patch;
    return this.db.transaction(async (tx) => {
      const [cols, vals] = toRow(rest);
      if (!cols.length) return this.get(id);
      const sets = cols.map((c, i) => `${c} = $${i + 1}`);
      const rows = await tx.query(`UPDATE tasks SET ${sets.join(', ')}, updated_at = $${vals.length + 1} WHERE id = $${vals.length + 2} RETURNING *`, [
        ...vals, now(), id,
      ]);
      if (!rows.length) return null;
      const task = toTask(rows[0]);
      if (event) await this.ledger.appendEvent(tx, task.project, event.type, { task: id, ...(event.payload ?? {}) });
      return task;
    }, CHAIN_LOCK);
  }

  /** `summary` names a run while it works (a specialist's label); finishing it writes the real one. */
  async startRun(r: Pick<AgentRun, 'taskId' | 'role' | 'runner' | 'startedAt'> & { summary?: string }): Promise<number> {
    const rows = await this.db.query<{ id: number }>(
      'INSERT INTO agent_runs (task_id, role, runner, started_at, summary) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [r.taskId, r.role, r.runner, r.startedAt, r.summary ?? ''],
    );
    return Number(rows[0].id);
  }

  async finishRun(id: number, r: Pick<AgentRun, 'exitCode' | 'ok' | 'summary' | 'usage' | 'transcriptPath'> & { limits?: LimitReading[] }): Promise<void> {
    await this.db.query(
      'UPDATE agent_runs SET ended_at = $1, exit_code = $2, ok = $3, summary = $4, usage = $5, transcript_path = $6 WHERE id = $7',
      [now(), r.exitCode, r.ok ? 1 : 0, r.summary.slice(0, 4000), r.usage ? JSON.stringify(r.usage) : null, r.transcriptPath, id],
    );
    // Never let bookkeeping fail the run, here or below.
    if (r.limits?.length) {
      try {
        const run = (await this.db.query<any>('SELECT runner FROM agent_runs WHERE id = $1', [id]))[0];
        if (run) await new LimitStore(this.db).record(run.runner, r.limits);
      } catch (e) {
        console.error(`limits: could not record agent run ${id}: ${(e as Error).message}`);
      }
    }
    // Spend: failed runs cost money too. Codex tokens are priced only when its model has a price.
    const u = r.usage;
    if (u && (u.costUsd !== undefined || u.inputTokens !== undefined || u.outputTokens !== undefined)) {
      // Never let bookkeeping fail the run (that would re-run a paid agent); backfill repairs a miss.
      try {
        const run = (await this.db.query<any>('SELECT r.task_id, r.role, r.runner, t.project FROM agent_runs r JOIN tasks t ON t.id = r.task_id WHERE r.id = $1', [id]))[0];
        if (run) {
          await new SpendStore(this.db).record({
            project: run.project, taskId: Number(run.task_id), source: u.step ?? run.role, runner: run.runner, model: u.model ?? null, runId: id,
            inputTokens: u.inputTokens ?? null, outputTokens: u.outputTokens ?? null, costUsd: u.costUsd ?? null,
          });
        }
      } catch (e) {
        console.error(`spend: could not record agent run ${id}: ${(e as Error).message}`);
      }
    }
  }

  async runs(taskId: number): Promise<AgentRun[]> {
    const rows = await this.db.query('SELECT * FROM agent_runs WHERE task_id = $1 ORDER BY id', [taskId]);
    return rows.map((r: any) => ({
      id: Number(r.id), taskId: Number(r.task_id), role: r.role, runner: r.runner, startedAt: r.started_at, endedAt: r.ended_at,
      exitCode: r.exit_code === null ? null : Number(r.exit_code), ok: Boolean(Number(r.ok)), summary: r.summary,
      usage: r.usage ? JSON.parse(r.usage) : null, transcriptPath: r.transcript_path,
    }));
  }

  /**
   * Every finding a task still has. A fix the person asked for hands the agent only what they
   * picked (`task.findings`); the others wait beside the task and are listed after those.
   */
  async allFindings(task: Pick<Task, 'id' | 'findings'>): Promise<Finding[]> {
    const rest: Finding[] = JSON.parse((await this.getCursor(restingKey(task.id))) || '[]');
    const have = new Set(task.findings.map(findingKey));
    return [...task.findings, ...rest.filter((f) => !have.has(findingKey(f)))];
  }

  async getCursor(key: string): Promise<string | null> {
    const r = (await this.db.query<{ value: string }>('SELECT value FROM cursors WHERE key = $1', [key]))[0];
    return r?.value ?? null;
  }

  async setCursor(key: string, value: string): Promise<void> {
    await this.db.query('INSERT INTO cursors (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, value]);
  }
}
