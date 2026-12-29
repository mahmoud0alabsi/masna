// Decision ledger: every gate decision, every observed outcome, the job queue,
// advisory reports posted to PRs, and a hash-chained event log so tampering
// with history is detectable. Backed by SQLite (default) or Postgres (team).

import { STOPPED } from './tasks/runs.ts';
import crypto from 'node:crypto';
import { SqliteDb, type Db } from './db.ts';
import type { GateDecision } from './gate.ts';
import type { LlmClassification, PullRequestFacts, Tier, Verdict } from './types.ts';

export interface StoredDecision {
  id: number;
  project: string;
  prNumber: number;
  headSha: string;
  baseSha: string;
  policyHash: string;
  policySource: string;
  mode: string;
  deterministicTier: Tier;
  llmTier: Tier | null;
  finalTier: Tier;
  verdict: Verdict;
  reasons: string[];
  tripwires: string[];
  llm: LlmClassification | null;
  createdAt: string;
  title: string;
  url: string;
  author: string;
  /** CI as it was when this was judged. */
  checks?: PullRequestFacts['checks'];
}

export interface Outcome {
  project: string;
  prNumber: number;
  state: 'open' | 'merged' | 'closed';
  mergedAt?: string;
  approvals: number;
  changesRequested: number;
  reverted: boolean;
  revertPr?: number;
}

export interface LedgerEvent {
  seq: number;
  ts: string;
  project: string;
  type: string;
  payload: any;
  hash: string;
}

export interface Job {
  id: number;
  project: string;
  prNumber: number;
  /** gate/outcome: prNumber is a PR. task: prNumber is a task id. linear/board: prNumber is 0.
   *  enforce: prNumber 0 = sweep after a kill-switch/tier change; otherwise a merge-queue group (reason "group:<sha>"). */
  kind: 'gate' | 'outcome' | 'task' | 'learn' | 'linear' | 'board' | 'enforce' | 'revert';
  reason: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  attempts: number;
  runAfter: string;
  lastError: string | null;
}

export interface Report {
  project: string;
  prNumber: number;
  channel: string;
  headSha: string;
  externalId: string;
  verdict: string;
  postedAt: string;
}

const GENESIS = '0'.repeat(64);
export const CHAIN_LOCK = 4_242_001; // advisory lock key for the event hash chain
const QUEUE_LOCK = 4_242_002; // advisory lock key for claiming jobs

function schema(kind: Db['kind']): string {
  const id = kind === 'postgres' ? 'BIGSERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  return `
    CREATE TABLE IF NOT EXISTS decisions (
      id ${id},
      project TEXT NOT NULL, pr INTEGER NOT NULL, head_sha TEXT NOT NULL, base_sha TEXT NOT NULL,
      policy_hash TEXT NOT NULL, policy_source TEXT NOT NULL, mode TEXT NOT NULL,
      det_tier TEXT NOT NULL, llm_tier TEXT, final_tier TEXT NOT NULL, verdict TEXT NOT NULL,
      reasons TEXT NOT NULL, tripwires TEXT NOT NULL, llm TEXT, facts TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE (project, pr, head_sha, policy_hash)
    );
    CREATE INDEX IF NOT EXISTS decisions_project_pr ON decisions (project, pr);
    CREATE TABLE IF NOT EXISTS outcomes (
      project TEXT NOT NULL, pr INTEGER NOT NULL, state TEXT NOT NULL, merged_at TEXT,
      approvals INTEGER NOT NULL, changes_requested INTEGER NOT NULL, reverted INTEGER NOT NULL,
      revert_pr INTEGER, synced_at TEXT NOT NULL,
      PRIMARY KEY (project, pr)
    );
    CREATE TABLE IF NOT EXISTS events (
      seq ${id},
      ts TEXT NOT NULL, project TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL,
      prev_hash TEXT NOT NULL, hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id ${id},
      project TEXT NOT NULL, pr INTEGER NOT NULL, kind TEXT NOT NULL, reason TEXT NOT NULL,
      status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, run_after TEXT NOT NULL,
      last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS jobs_status ON jobs (status, run_after);
    CREATE TABLE IF NOT EXISTS reports (
      project TEXT NOT NULL, pr INTEGER NOT NULL, channel TEXT NOT NULL, head_sha TEXT NOT NULL,
      external_id TEXT NOT NULL, verdict TEXT NOT NULL, posted_at TEXT NOT NULL,
      PRIMARY KEY (project, pr, channel)
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id ${id},
      project TEXT NOT NULL, source TEXT NOT NULL, linear_id TEXT, linear_key TEXT, linear_url TEXT,
      title TEXT NOT NULL, body TEXT NOT NULL, body_hash TEXT NOT NULL, state TEXT NOT NULL, resume_state TEXT,
      stuck_reason TEXT, plan TEXT, plan_hash TEXT, plan_files TEXT NOT NULL, plan_body_hash TEXT,
      approved_by TEXT, approved_via TEXT, revise_notes TEXT, fix_rounds INTEGER NOT NULL, fix_grant INTEGER NOT NULL,
      findings TEXT NOT NULL, branch TEXT, pr_number INTEGER, pr_url TEXT, attempts INTEGER NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, num INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS tasks_linear ON tasks (linear_id);
    CREATE INDEX IF NOT EXISTS tasks_project_state ON tasks (project, state);
    CREATE TABLE IF NOT EXISTS task_workflow (
      task_id INTEGER PRIMARY KEY, preset TEXT NOT NULL, hash TEXT NOT NULL, settings TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS task_extras (
      task_id INTEGER PRIMARY KEY, plan_steps TEXT NOT NULL, plan_pages TEXT NOT NULL, deviations TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS proof (
      id ${id},
      task_id INTEGER NOT NULL, commit_sha TEXT, created_at TEXT NOT NULL, body TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS proof_task ON proof (task_id);
    CREATE TABLE IF NOT EXISTS agent_runs (
      id ${id},
      task_id INTEGER NOT NULL, role TEXT NOT NULL, runner TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT,
      exit_code INTEGER, ok INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', usage TEXT, transcript_path TEXT
    );
    CREATE INDEX IF NOT EXISTS agent_runs_task ON agent_runs (task_id);
    CREATE TABLE IF NOT EXISTS spend (
      id ${id},
      project TEXT NOT NULL, task_id INTEGER, pr_number INTEGER, source TEXT NOT NULL, runner TEXT NOT NULL, model TEXT,
      input_tokens INTEGER, output_tokens INTEGER, usd ${kind === 'postgres' ? 'DOUBLE PRECISION' : 'REAL'}, priced TEXT NOT NULL,
      run_id INTEGER, at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS spend_run ON spend (run_id);
    CREATE INDEX IF NOT EXISTS spend_project_at ON spend (project, at);
    CREATE TABLE IF NOT EXISTS merge_watch (
      project TEXT NOT NULL, pr INTEGER NOT NULL, title TEXT NOT NULL, merge_sha TEXT NOT NULL, before_sha TEXT NOT NULL,
      merged_at TEXT NOT NULL, auto INTEGER NOT NULL, status TEXT NOT NULL, check_name TEXT, run_url TEXT, revert_pr INTEGER,
      revert_sha TEXT, auto_merge INTEGER NOT NULL DEFAULT 0, revert_opened_at TEXT, reason TEXT, updated_at TEXT NOT NULL,
      failed_run_id INTEGER, confirm_by TEXT, group_prs TEXT,
      PRIMARY KEY (project, pr)
    );
    CREATE INDEX IF NOT EXISTS merge_watch_status ON merge_watch (status);
    CREATE TABLE IF NOT EXISTS plan_limits (
      id ${id},
      runner TEXT NOT NULL, span TEXT NOT NULL, used INTEGER NOT NULL, resets_at TEXT NOT NULL, at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS plan_limits_runner_at ON plan_limits (runner, at);
    CREATE TABLE IF NOT EXISTS cursors (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS kept_reads (key TEXT PRIMARY KEY, value TEXT NOT NULL, at TEXT NOT NULL);`;
}

const now = () => new Date().toISOString();

/**
 * A task's number counts from 1 in its project; its id stays what everything else points at. A
 * database from before numbers gets them here, oldest first, after a copy of it is set aside.
 */
async function numberTasks(db: Db): Promise<void> {
  const has = async (on: Db) => (await on.query(on.kind === 'sqlite'
    ? "SELECT name FROM pragma_table_info('tasks') WHERE name = 'num'"
    : "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'tasks' AND column_name = 'num'")).length > 0;
  if (!(await has(db)) && db instanceof SqliteDb && (await db.query('SELECT 1 AS one FROM tasks LIMIT 1')).length) await db.keepCopy('before-task-numbers');
  await db.transaction(async (tx) => {
    if (!(await has(tx))) await tx.query('ALTER TABLE tasks ADD COLUMN num INTEGER');
    // Also a task an older Masna added after this one numbered the rest.
    await tx.query('UPDATE tasks SET num = (SELECT COUNT(*) FROM tasks t WHERE t.project = tasks.project AND t.id <= tasks.id) WHERE num IS NULL');
    await tx.query('CREATE UNIQUE INDEX IF NOT EXISTS tasks_number ON tasks (project, num)');
  }, CHAIN_LOCK);
}

export class Ledger {
  readonly db: Db;

  private constructor(db: Db) {
    this.db = db;
  }

  static async open(db: Db): Promise<Ledger> {
    for (const stmt of schema(db.kind).split(';').map((s) => s.trim()).filter(Boolean)) await db.query(stmt);
    await numberTasks(db);
    return new Ledger(db);
  }

  async close(): Promise<void> {
    await this.db.close();
  }

  /** Appends one hash-chained event. Call inside a transaction holding CHAIN_LOCK. */
  async appendEvent(tx: Db, project: string, type: string, payload: unknown): Promise<void> {
    const last = (await tx.query<{ hash: string }>('SELECT hash FROM events ORDER BY seq DESC LIMIT 1'))[0];
    const prev = last?.hash ?? GENESIS;
    const ts = now();
    const body = JSON.stringify(payload);
    const hash = chainHash(prev, ts, project, type, body);
    await tx.query('INSERT INTO events (ts, project, type, payload, prev_hash, hash) VALUES ($1, $2, $3, $4, $5, $6)', [
      ts, project, type, body, prev, hash,
    ]);
  }

  /** Records a standalone event in the hash chain. */
  async recordEvent(project: string, type: string, payload: unknown): Promise<void> {
    await this.db.transaction((tx) => this.appendEvent(tx, project, type, payload), CHAIN_LOCK);
  }

  /**
   * Records a decision. Returns false if this exact (PR, SHA, policy) was already decided the same way.
   * The same head can be judged again with a different verdict when only CI changed (it finished, or a
   * re-run passed): that replaces the stored verdict, so lists never keep "CI still running" forever.
   */
  async recordDecision(d: GateDecision): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const prior = (await tx.query(
        'SELECT id, verdict FROM decisions WHERE project = $1 AND pr = $2 AND head_sha = $3 AND policy_hash = $4',
        [d.project, d.prNumber, d.headSha, d.policyHash],
      ))[0] as { id: number; verdict: string } | undefined;
      if (prior) {
        if (prior.verdict === d.verdict) return false;
        await tx.query(
          `UPDATE decisions SET verdict = $1, reasons = $2, facts = $3, base_sha = $4, created_at = $5 WHERE id = $6`,
          [d.verdict, JSON.stringify(d.reasons), JSON.stringify(d.facts), d.baseSha, now(), prior.id],
        );
        await this.appendEvent(tx, d.project, 'gate.decision', {
          pr: d.prNumber, head_sha: d.headSha, policy_hash: d.policyHash, final_tier: d.finalTier, verdict: d.verdict, was: prior.verdict,
        });
        return true;
      }
      const rows = await tx.query(
        `INSERT INTO decisions (project, pr, head_sha, base_sha, policy_hash, policy_source, mode, det_tier, llm_tier,
           final_tier, verdict, reasons, tripwires, llm, facts, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
         ON CONFLICT (project, pr, head_sha, policy_hash) DO NOTHING RETURNING id`,
        [
          d.project, d.prNumber, d.headSha, d.baseSha, d.policyHash, d.policySource, d.mode, d.deterministicTier,
          d.llm?.tier ?? null, d.finalTier, d.verdict, JSON.stringify(d.reasons), JSON.stringify(d.tripwires),
          d.llm ? JSON.stringify(d.llm) : null, JSON.stringify(d.facts), now(),
        ],
      );
      if (!rows.length) return false;
      await this.appendEvent(tx, d.project, 'gate.decision', {
        pr: d.prNumber, head_sha: d.headSha, policy_hash: d.policyHash, final_tier: d.finalTier, verdict: d.verdict,
      });
      return true;
    }, CHAIN_LOCK);
  }

  async recordOutcome(o: Outcome): Promise<void> {
    await this.db.transaction(async (tx) => {
      const prev = (await tx.query('SELECT * FROM outcomes WHERE project = $1 AND pr = $2', [o.project, o.prNumber]))[0];
      await tx.query(
        `INSERT INTO outcomes (project, pr, state, merged_at, approvals, changes_requested, reverted, revert_pr, synced_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (project, pr) DO UPDATE SET state = excluded.state, merged_at = excluded.merged_at,
           approvals = excluded.approvals, changes_requested = excluded.changes_requested,
           reverted = excluded.reverted, revert_pr = excluded.revert_pr, synced_at = excluded.synced_at`,
        [o.project, o.prNumber, o.state, o.mergedAt ?? null, o.approvals, o.changesRequested, o.reverted ? 1 : 0, o.revertPr ?? null, now()],
      );
      const changed =
        !prev || prev.state !== o.state || Number(prev.changes_requested) !== o.changesRequested || Boolean(Number(prev.reverted)) !== o.reverted;
      if (changed) await this.appendEvent(tx, o.project, 'pr.outcome', o);
    }, CHAIN_LOCK);
  }

  private toDecision(r: Row): StoredDecision {
    const facts: PullRequestFacts = JSON.parse(r.facts);
    return {
      id: Number(r.id),
      project: r.project,
      prNumber: Number(r.pr),
      headSha: r.head_sha,
      baseSha: r.base_sha,
      policyHash: r.policy_hash,
      policySource: r.policy_source,
      mode: r.mode,
      deterministicTier: r.det_tier,
      llmTier: r.llm_tier ?? null,
      finalTier: r.final_tier,
      verdict: r.verdict,
      reasons: JSON.parse(r.reasons),
      tripwires: JSON.parse(r.tripwires),
      llm: r.llm ? JSON.parse(r.llm) : null,
      createdAt: r.created_at,
      title: facts.title,
      url: facts.url,
      author: facts.author,
      checks: facts.checks,
    };
  }

  /** When the factory first judged a PR in this project, or null if it never has. */
  async firstDecisionAt(project: string): Promise<string | null> {
    const [row] = await this.db.query<{ at: string | null }>('SELECT MIN(created_at) AS at FROM decisions WHERE project = $1', [project]);
    return row?.at ?? null;
  }

  /** Latest decision per PR for a project (or all projects), newest first. */
  async latestDecisions(project?: string): Promise<StoredDecision[]> {
    const rows = await this.db.query(
      `SELECT d.* FROM decisions d
       JOIN (SELECT project, pr, MAX(id) AS id FROM decisions GROUP BY project, pr) m ON m.id = d.id
       ${project ? 'WHERE d.project = $1' : ''} ORDER BY d.id DESC`,
      project ? [project] : [],
    );
    return rows.map((r) => this.toDecision(r));
  }

  /** Every decision ever made for one PR, newest first. */
  async decisionHistory(project: string, pr: number): Promise<StoredDecision[]> {
    const rows = await this.db.query('SELECT * FROM decisions WHERE project = $1 AND pr = $2 ORDER BY id DESC', [project, pr]);
    return rows.map((r) => this.toDecision(r));
  }

  /** Full facts (files, sizes) for a stored decision. */
  async decisionFacts(id: number): Promise<PullRequestFacts | null> {
    const r = (await this.db.query<{ facts: string }>('SELECT facts FROM decisions WHERE id = $1', [id]))[0];
    return r ? JSON.parse(r.facts) : null;
  }

  async outcomes(project?: string): Promise<Map<string, Outcome>> {
    const rows = await this.db.query(`SELECT * FROM outcomes ${project ? 'WHERE project = $1' : ''}`, project ? [project] : []);
    const map = new Map<string, Outcome>();
    for (const r of rows) {
      map.set(`${r.project}#${r.pr}`, {
        project: r.project,
        prNumber: Number(r.pr),
        state: r.state,
        mergedAt: r.merged_at ?? undefined,
        approvals: Number(r.approvals),
        changesRequested: Number(r.changes_requested),
        reverted: Boolean(Number(r.reverted)),
        revertPr: r.revert_pr == null ? undefined : Number(r.revert_pr),
      });
    }
    return map;
  }

  /**
   * Newest events first. With `task` or `pr`, only that story's events, oldest first;
   * `pr` needs `project`, since PR numbers repeat across projects.
   */
  async events(opts: { limit?: number; project?: string; task?: number; pr?: number } = {}): Promise<LedgerEvent[]> {
    const params: unknown[] = [];
    const where: string[] = [];
    if (opts.project) {
      params.push(opts.project);
      where.push(`project = $${params.length}`);
    }
    const story = opts.task !== undefined || (opts.pr !== undefined && Boolean(opts.project));
    if (opts.task !== undefined) {
      params.push(`%"task":${opts.task}%`);
      where.push(`payload LIKE $${params.length}`);
    } else if (story) {
      params.push(`%"pr":${opts.pr}%`, `%"prNumber":${opts.pr}%`);
      where.push(`(payload LIKE $${params.length - 1} OR payload LIKE $${params.length})`);
    }
    params.push(story ? 5000 : (opts.limit ?? 100));
    // Stories read the newest matches, then turn them oldest first.
    const sql = `SELECT * FROM events ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY seq DESC LIMIT $${params.length}`;
    const rows = await this.db.query(sql, params);
    let out: LedgerEvent[] = (story ? [...rows].reverse() : rows).map((r) => ({ seq: Number(r.seq), ts: r.ts, project: r.project, type: r.type, payload: JSON.parse(r.payload), hash: r.hash }));
    if (opts.task !== undefined) out = out.filter((e) => (e.payload as { task?: unknown } | null)?.task === opts.task);
    else if (story)
      out = out.filter((e) => {
        const pl = (e.payload ?? {}) as { pr?: unknown; prNumber?: unknown };
        return pl.pr === opts.pr || pl.prNumber === opts.pr;
      });
    return story ? out.slice(-(opts.limit ?? 500)) : out;
  }

  /** Events in a span of time, oldest first; `types` keeps only those event types. */
  async eventsBetween(from: string, to: string, opts: { project?: string; types?: string[] } = {}): Promise<LedgerEvent[]> {
    const params: unknown[] = [from, to];
    const where = ['ts >= $1', 'ts <= $2'];
    if (opts.project) {
      params.push(opts.project);
      where.push(`project = $${params.length}`);
    }
    if (opts.types?.length) {
      where.push(`type IN (${opts.types.map((t) => (params.push(t), `$${params.length}`)).join(', ')})`);
    }
    const rows = await this.db.query(`SELECT * FROM events WHERE ${where.join(' AND ')} ORDER BY seq ASC`, params);
    return rows.map((r) => ({ seq: Number(r.seq), ts: r.ts, project: r.project, type: r.type, payload: JSON.parse(r.payload), hash: r.hash }));
  }

  /** How many pull requests the gate judged in a span of time. A pull request judged again counts once. */
  async judgedBetween(from: string, to: string, project?: string): Promise<number> {
    const events = await this.eventsBetween(from, to, { project, types: ['gate.decision'] });
    return new Set(events.map((e) => `${e.project}#${String((e.payload as { pr?: unknown } | null)?.pr)}`)).size;
  }

  /** PRs whose task GitHub closed as merged (a task.done event with by "github"). */
  async githubMergedTaskPrs(project: string): Promise<Set<number>> {
    const rows = await this.db.query("SELECT payload FROM events WHERE project = $1 AND type = 'task.done' AND payload LIKE $2", [project, '%"by":"github"%']);
    const out = new Set<number>();
    for (const r of rows) {
      const pl = JSON.parse(r.payload);
      if (pl.by === 'github' && typeof pl.pr === 'number') out.add(pl.pr);
    }
    return out;
  }

  /** Every event about one task, newest first, however old. */
  async taskEvents(project: string, taskId: number): Promise<LedgerEvent[]> {
    const rows = await this.db.query('SELECT * FROM events WHERE project = $1 AND payload LIKE $2 ORDER BY seq DESC', [project, `%"task":${taskId}%`]);
    return rows
      .map((r) => ({ seq: Number(r.seq), ts: r.ts, project: r.project, type: r.type, payload: JSON.parse(r.payload), hash: r.hash }))
      .filter((e) => e.payload?.task === taskId);
  }

  /** Re-computes the hash chain. Returns the first broken seq, or ok. */
  async verify(): Promise<{ ok: boolean; events: number; brokenAt?: number }> {
    const rows = await this.db.query('SELECT * FROM events ORDER BY seq');
    let prev = GENESIS;
    for (const r of rows) {
      if (r.prev_hash !== prev || r.hash !== chainHash(prev, r.ts, r.project, r.type, r.payload)) {
        return { ok: false, events: rows.length, brokenAt: Number(r.seq) };
      }
      prev = r.hash;
    }
    return { ok: true, events: rows.length };
  }

  // -------------------------------------------------------------------------
  // Job queue (durable; survives restarts; safe with several workers on Postgres)

  /** Queues a job unless the same (project, PR, kind) is already queued. Returns the job id or null. */
  async enqueue(project: string, pr: number, kind: Job['kind'], reason: string, delayMs = 0, opts: { sooner?: boolean } = {}): Promise<number | null> {
    return this.db.transaction(async (tx) => {
      const dup = await tx.query(
        "SELECT id FROM jobs WHERE project = $1 AND pr = $2 AND kind = $3 AND status = 'queued'",
        [project, pr, kind],
      );
      if (dup.length) {
        // A person asked: a job waiting for later (a retry, a recheck) runs now instead.
        const due = new Date(Date.now() + delayMs).toISOString();
        if (opts.sooner) await tx.query('UPDATE jobs SET run_after = $1, reason = $2 WHERE id = $3 AND run_after > $1', [due, reason, dup[0].id]);
        return null;
      }
      const t = now();
      const rows = await tx.query<{ id: number }>(
        `INSERT INTO jobs (project, pr, kind, reason, status, attempts, run_after, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'queued', 0, $5, $6, $6) RETURNING id`,
        [project, pr, kind, reason, new Date(Date.now() + delayMs).toISOString(), t],
      );
      return Number(rows[0].id);
    }, QUEUE_LOCK);
  }

  /**
   * Claims the oldest due job of a lane ('agents': task jobs, which may run an agent for minutes;
   * 'jobs': everything else; omitted: any). A job whose PR or task already has a job running waits,
   * so two workers never act on the same PR or task at once.
   */
  async claimNext(lane?: 'jobs' | 'agents'): Promise<Job | null> {
    const laneSql = lane === 'agents' ? " AND j.kind IN ('task', 'learn')" : lane === 'jobs' ? " AND j.kind NOT IN ('task', 'learn')" : '';
    return this.db.transaction(async (tx) => {
      const r = (
        await tx.query(
          `SELECT j.* FROM jobs j WHERE j.status = 'queued' AND j.run_after <= $1${laneSql}
             AND NOT EXISTS (SELECT 1 FROM jobs b WHERE b.status = 'running' AND b.project = j.project AND b.pr = j.pr
                             AND (CASE WHEN b.kind IN ('task', 'learn') THEN 1 ELSE 0 END) = (CASE WHEN j.kind IN ('task', 'learn') THEN 1 ELSE 0 END))
           ORDER BY j.run_after, j.id LIMIT 1`,
          [now()],
        )
      )[0];
      if (!r) return null;
      await tx.query("UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at = $1 WHERE id = $2", [now(), r.id]);
      return this.toJob({ ...r, status: 'running', attempts: Number(r.attempts) + 1 });
    }, QUEUE_LOCK);
  }

  /** Jobs that are waiting or gave up, oldest due first, for the Queue page. */
  async jobsIn(status: 'queued' | 'failed' | 'running', limit = 200): Promise<(Job & { lastError: string | null; runAfter: string; createdAt: string; updatedAt: string })[]> {
    const rows = await this.db.query(`SELECT * FROM jobs WHERE status = $1 ORDER BY ${status === 'failed' ? 'updated_at DESC' : 'run_after, id'} LIMIT $2`, [status, limit]);
    return rows.map((r: any) => ({ ...this.toJob(r), lastError: r.last_error ?? null, runAfter: r.run_after, createdAt: r.created_at, updatedAt: r.updated_at }));
  }

  /** Jobs finished or given up since a time, by kind, with how long they waited to start (ms, average). */
  async jobStats(since: string): Promise<{ kind: string; done: number; failed: number }[]> {
    const rows = await this.db.query<{ kind: string; status: string; n: number }>(
      "SELECT kind, status, COUNT(*) AS n FROM jobs WHERE updated_at >= $1 AND status IN ('done', 'failed') GROUP BY kind, status",
      [since],
    );
    const by = new Map<string, { kind: string; done: number; failed: number }>();
    for (const r of rows) {
      const k = by.get(r.kind) ?? { kind: r.kind, done: 0, failed: 0 };
      if (r.status === 'done') k.done = Number(r.n);
      else k.failed = Number(r.n);
      by.set(r.kind, k);
    }
    return [...by.values()].sort((a, b) => b.done + b.failed - (a.done + a.failed));
  }

  /** Agent runs that have not ended (a container is building or reviewing a task). */
  async openAgentRuns(): Promise<{ id: number; taskId: number; role: string; runner: string; startedAt: string }[]> {
    const rows = await this.db.query('SELECT id, task_id, role, runner, started_at FROM agent_runs r WHERE ended_at IS NULL AND NOT EXISTS (SELECT 1 FROM agent_runs l WHERE l.task_id = r.task_id AND l.id > r.id) ORDER BY started_at');
    return rows.map((r: any) => ({ id: Number(r.id), taskId: Number(r.task_id), role: r.role, runner: r.runner, startedAt: r.started_at }));
  }

  /**
   * Ends the runs a closed or crashed engine left open, which would otherwise show as live for ever.
   * How long they ran is not known, so they are given no time.
   */
  async closeLeftRuns(): Promise<void> {
    await this.db.query('UPDATE agent_runs SET ended_at = started_at, ok = 0, summary = $1 WHERE ended_at IS NULL AND started_at < $2', [STOPPED, now()]);
  }

  async completeJob(id: number): Promise<void> {
    await this.db.query("UPDATE jobs SET status = 'done', last_error = NULL, updated_at = $1 WHERE id = $2", [now(), id]);
  }

  /** Retries with backoff until maxAttempts, then marks failed. */
  async failJob(job: Job, error: string, maxAttempts = 5): Promise<void> {
    if (job.attempts >= maxAttempts) {
      await this.db.query("UPDATE jobs SET status = 'failed', last_error = $1, updated_at = $2 WHERE id = $3", [error, now(), job.id]);
      return;
    }
    const delay = Math.min(60_000 * 2 ** (job.attempts - 1), 30 * 60_000);
    await this.db.query("UPDATE jobs SET status = 'queued', last_error = $1, run_after = $2, updated_at = $3 WHERE id = $4", [
      error, new Date(Date.now() + delay).toISOString(), now(), job.id,
    ]);
  }

  /** Puts jobs that gave up back in the queue, with fresh tries (after the cause was fixed). */
  async retryFailed(project?: string): Promise<number> {
    const rows = await this.db.query<{ id: number }>(
      `UPDATE jobs SET status = 'queued', attempts = 0, run_after = $1, updated_at = $1 WHERE status = 'failed'${project ? ' AND project = $2' : ''} RETURNING id`,
      project ? [now(), project] : [now()],
    );
    return rows.length;
  }

  /** Jobs left 'running' by a crashed worker go back to the queue. */
  async requeueStale(olderThanMs = 10 * 60_000): Promise<void> {
    await this.db.query("UPDATE jobs SET status = 'queued', updated_at = $1 WHERE status = 'running' AND updated_at < $2", [
      now(), new Date(Date.now() - olderThanMs).toISOString(),
    ]);
  }

  async recentJobs(limit = 50): Promise<Job[]> {
    return (await this.db.query('SELECT * FROM jobs ORDER BY id DESC LIMIT $1', [limit])).map((r) => this.toJob(r));
  }

  async jobCounts(): Promise<Record<string, number>> {
    const rows = await this.db.query<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status');
    return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
  }

  private toJob(r: Row): Job {
    return {
      id: Number(r.id), project: r.project, prNumber: Number(r.pr), kind: r.kind, reason: r.reason,
      status: r.status, attempts: Number(r.attempts), runAfter: r.run_after, lastError: r.last_error ?? null,
    };
  }

  // -------------------------------------------------------------------------
  // Advisory reports posted back to the git host

  async getReport(project: string, pr: number, channel: string): Promise<Report | null> {
    const r = (await this.db.query('SELECT * FROM reports WHERE project = $1 AND pr = $2 AND channel = $3', [project, pr, channel]))[0];
    return r
      ? { project: r.project, prNumber: Number(r.pr), channel: r.channel, headSha: r.head_sha, externalId: r.external_id, verdict: r.verdict, postedAt: r.posted_at }
      : null;
  }

  async saveReport(r: Omit<Report, 'postedAt'>): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO reports (project, pr, channel, head_sha, external_id, verdict, posted_at) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (project, pr, channel) DO UPDATE SET head_sha = excluded.head_sha, external_id = excluded.external_id,
           verdict = excluded.verdict, posted_at = excluded.posted_at`,
        [r.project, r.prNumber, r.channel, r.headSha, r.externalId, r.verdict, now()],
      );
      await this.appendEvent(tx, r.project, 'report.posted', { pr: r.prNumber, channel: r.channel, head_sha: r.headSha, verdict: r.verdict });
    }, CHAIN_LOCK);
  }
}

type Row = Record<string, any>;

function chainHash(prev: string, ts: string, project: string, type: string, payload: string): string {
  return crypto.createHash('sha256').update([prev, ts, project, type, payload].join('\u0000')).digest('hex');
}
