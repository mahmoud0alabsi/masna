// Model spend: one row per paid model call (agent runs, the gate's risk check), and the
// monthly totals the CLI and dashboard show. Show only: nothing here limits or skips work.
// Never invents a price: a call with no reported cost and no table price keeps its tokens
// and is counted as "price unknown", never as dollars.
import type { Db } from '../db.ts';

export type Priced = 'reported' | 'table' | 'unknown';

/** USD per million tokens. */
export interface Price {
  input: number;
  output: number;
}

/** Anthropic first-party API list prices, checked 2026-12-26. Config `prices:` overrides. */
export const DEFAULT_PRICES: Record<string, Price> = {
  'claude-fable-5-2': { input: 8, output: 40 },
  'claude-opus-5-6': { input: 4, output: 20 },
  'claude-sonnet-5-6': { input: 2, output: 10 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 }, // prompts up to 100K tokens; longer ones cost more
};

export interface SpendRow {
  project: string;
  taskId?: number | null;
  prNumber?: number | null;
  /** Agent step (plan, build, review, challenge, fix, pr_comments, ci_fix, conflict) or `risk_check`. */
  source: string;
  /** `claude`, `codex`, `opencode`, `anthropic-api`. */
  runner: string;
  model?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  /** Dollars the runner itself reported (Claude Code). */
  costUsd?: number | null;
  /** The agent run this came from; at most one row per run. */
  runId?: number | null;
  at?: string;
}

export interface SpendTotal {
  usd: number;
  /** Tokens of calls with no price. */
  unknownTokens: number;
  unknownCalls: number;
  calls: number;
}

/** Spend in any span of time: the total, and the same split by step, by model and by task as a month's summary. */
export interface SpendRange {
  total: SpendTotal;
  bySource: Record<string, SpendTotal>;
  byModel: Record<string, SpendTotal>;
  byTask: { taskId: number; num: number; title: string; project: string; total: SpendTotal }[];
}

export interface SpendSummary {
  month: string;
  total: SpendTotal;
  byProject: Record<string, SpendTotal>;
  bySource: Record<string, SpendTotal>;
  /** By the model that ran; calls that did not say are under "unknown". */
  byModel: Record<string, SpendTotal>;
  byTask: { taskId: number; num: number; title: string; project: string; total: SpendTotal }[];
  /** The 6 months ending at `month`, oldest first, zero-filled. */
  months: { month: string; total: SpendTotal }[];
  /** Every UTC day of `month`, zero-filled. */
  days: { day: string; total: SpendTotal }[];
}

const round = (n: number) => Math.round(n * 1e9) / 1e9;

export function priceRow(row: SpendRow, prices: Record<string, Price>): { usd: number | null; priced: Priced } {
  if (typeof row.costUsd === 'number' && Number.isFinite(row.costUsd)) return { usd: round(row.costUsd), priced: 'reported' };
  const p = row.model ? prices[row.model] : undefined;
  if (p && typeof row.inputTokens === 'number' && typeof row.outputTokens === 'number') {
    return { usd: round((row.inputTokens * p.input + row.outputTokens * p.output) / 1e6), priced: 'table' };
  }
  return { usd: null, priced: 'unknown' };
}

export function currentMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export function formatUsd(n: number): string {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "$4.00", "$4.00 + 1,500 tokens, price unknown", or "1,500 tokens, price unknown". */
export function spendText(t: SpendTotal): string {
  const unknown = t.unknownCalls ? `${t.unknownTokens.toLocaleString('en-US')} tokens, price unknown` : '';
  if (!unknown) return formatUsd(t.usd);
  return t.calls > t.unknownCalls ? `${formatUsd(t.usd)} + ${unknown}` : unknown;
}

export const SOURCE_LABEL: Record<string, string> = {
  risk_check: 'risk check',
  plan: 'planning agent',
  build: 'coding agent',
  review: 'review agent',
  specialists: 'specialist reviewers',
  challenge: 'challenger',
  fix: 'fixing agent',
  pr_comments: 'PR comment fixes',
  ci_fix: 'CI fixes',
  conflict: 'conflict fixes',
};

/** `YYYY-MM` shifted by `delta` months. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

const zero = (): SpendTotal => ({ usd: 0, unknownTokens: 0, unknownCalls: 0, calls: 0 });

function add(t: SpendTotal, r: { usd: number | null; priced: string; input_tokens: number | null; output_tokens: number | null }): void {
  t.calls++;
  if (r.priced === 'unknown' || r.usd === null) {
    t.unknownCalls++;
    t.unknownTokens += Number(r.input_tokens ?? 0) + Number(r.output_tokens ?? 0);
  } else t.usd = round(t.usd + Number(r.usd));
}

export class SpendStore {
  private db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** Records spend without ever throwing: bookkeeping must never stop or repeat paid work. */
  async tryRecord(row: SpendRow, prices: Record<string, Price> = DEFAULT_PRICES, log: (m: string) => void = console.error): Promise<void> {
    try {
      await this.record(row, prices);
    } catch (e) {
      log(`spend: could not record ${row.source} for ${row.project}: ${(e as Error).message}`);
    }
  }

  async record(row: SpendRow, prices: Record<string, Price> = DEFAULT_PRICES): Promise<void> {
    const { usd, priced } = priceRow(row, prices);
    await this.db.query(
      `INSERT INTO spend (project, task_id, pr_number, source, runner, model, input_tokens, output_tokens, usd, priced, run_id, at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT (run_id) DO NOTHING`,
      [
        row.project, row.taskId ?? null, row.prNumber ?? null, row.source, row.runner, row.model ?? null,
        row.inputTokens ?? null, row.outputTokens ?? null, usd, priced, row.runId ?? null, row.at ?? new Date().toISOString(),
      ],
    );
  }

  /** Copies agent runs that finished with usage but have no spend row yet. Returns how many. */
  async backfill(): Promise<number> {
    const runs = await this.db.query<any>(
      `SELECT r.id, r.task_id, r.role, r.runner, r.usage, r.ended_at, t.project FROM agent_runs r
       JOIN tasks t ON t.id = r.task_id
       WHERE r.usage IS NOT NULL AND r.ended_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM spend s WHERE s.run_id = r.id)`,
    );
    let n = 0;
    for (const r of runs) {
      let u: any;
      try {
        u = JSON.parse(r.usage);
      } catch {
        continue;
      }
      if (typeof u?.costUsd !== 'number' && typeof u?.inputTokens !== 'number' && typeof u?.outputTokens !== 'number') continue;
      await this.record({
        project: r.project, taskId: Number(r.task_id), source: u.step ?? r.role, runner: r.runner, model: u.model ?? null,
        inputTokens: u.inputTokens ?? null, outputTokens: u.outputTokens ?? null, costUsd: u.costUsd ?? null, runId: Number(r.id), at: r.ended_at,
      });
      n++;
    }
    return n;
  }

  /** Priced dollars since a time, and how many calls had no known price. */
  async totalSince(since: string, project?: string): Promise<{ usd: number; unpriced: number }> {
    const rows = await this.db.query<any>(
      `SELECT usd, priced FROM spend WHERE at >= $1${project ? ' AND project = $2' : ''}`,
      project ? [since, project] : [since],
    );
    let usd = 0;
    let unpriced = 0;
    for (const r of rows) {
      if (r.priced === 'unknown' || r.usd === null) unpriced++;
      else usd += Number(r.usd);
    }
    return { usd, unpriced };
  }

  async between(from: string, to: string, project?: string): Promise<SpendRange> {
    const rows = await this.db.query<any>(
      `SELECT s.project, s.source, s.model, s.task_id, s.usd, s.priced, s.input_tokens, s.output_tokens, t.title, t.num
       FROM spend s LEFT JOIN tasks t ON t.id = s.task_id
       WHERE s.at >= $1 AND s.at <= $2${project ? ' AND s.project = $3' : ''}`,
      project ? [from, to, project] : [from, to],
    );
    const out: SpendRange = { total: zero(), bySource: {}, byModel: {}, byTask: [] };
    const tasks = new Map<number, SpendRange['byTask'][number]>();
    for (const r of rows) {
      add(out.total, r);
      add((out.bySource[r.source] ??= zero()), r);
      add((out.byModel[r.model || 'unknown'] ??= zero()), r);
      if (r.task_id != null) {
        const id = Number(r.task_id);
        const t = tasks.get(id) ?? { taskId: id, num: Number(r.num ?? id), title: r.title ?? `task ${id}`, project: r.project, total: zero() };
        tasks.set(id, t);
        add(t.total, r);
      }
    }
    out.byTask = [...tasks.values()].sort((a, b) => b.total.usd - a.total.usd || b.total.calls - a.total.calls);
    return out;
  }

  async summary(month: string, project?: string): Promise<SpendSummary> {
    const first = shiftMonth(month, -5);
    const end = shiftMonth(month, 1);
    const rows = await this.db.query<any>(
      `SELECT s.project, s.source, s.model, s.task_id, s.usd, s.priced, s.input_tokens, s.output_tokens, s.at, t.title, t.num
       FROM spend s LEFT JOIN tasks t ON t.id = s.task_id
       WHERE s.at >= $1 AND s.at < $2${project ? ' AND s.project = $3' : ''}`,
      project ? [first, end, project] : [first, end],
    );
    const months = Array.from({ length: 6 }, (_, i) => ({ month: shiftMonth(first, i), total: zero() }));
    const [y, mo] = month.split('-').map(Number);
    const daysIn = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const days = Array.from({ length: daysIn }, (_, i) => ({ day: `${month}-${String(i + 1).padStart(2, '0')}`, total: zero() }));
    const s: SpendSummary = { month, total: zero(), byProject: {}, bySource: {}, byModel: {}, byTask: [], months, days };
    const tasks = new Map<number, SpendSummary['byTask'][number]>();
    for (const r of rows) {
      const m = String(r.at).slice(0, 7);
      const slot = months.find((x) => x.month === m);
      if (slot) add(slot.total, r);
      if (m !== month) continue;
      add(s.total, r);
      const d = days[Number(String(r.at).slice(8, 10)) - 1];
      if (d) add(d.total, r);
      add((s.byProject[r.project] ??= zero()), r);
      add((s.bySource[r.source] ??= zero()), r);
      add((s.byModel[r.model || 'unknown'] ??= zero()), r);
      if (r.task_id != null) {
        const id = Number(r.task_id);
        const t = tasks.get(id) ?? { taskId: id, num: Number(r.num ?? id), title: r.title ?? `task ${id}`, project: r.project, total: zero() };
        tasks.set(id, t);
        add(t.total, r);
      }
    }
    s.byTask = [...tasks.values()].sort((a, b) => b.total.usd - a.total.usd || b.total.calls - a.total.calls);
    return s;
  }
}
