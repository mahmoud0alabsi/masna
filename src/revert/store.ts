import type { Db } from '../db.ts';

export type WatchStatus = 'watching' | 'rerun_requested' | 'reverting' | 'revert_open' | 'reverted' | 'reported' | 'skipped' | 'unconfirmed' | 'clean';

/** One merged PR the factory watches after the merge. */
export interface MergeWatch {
  project: string;
  pr: number;
  title: string;
  mergeSha: string;
  beforeSha: string;
  mergedAt: string;
  /** The factory merged it without a person. */
  auto: boolean;
  status: WatchStatus;
  check: string | null;
  runUrl: string | null;
  revertPr: number | null;
  /** The commit the factory pushed as the revert. */
  revertSha: string | null;
  /** The factory may merge the revert itself. */
  autoMerge: boolean;
  revertOpenedAt: string | null;
  reason: string | null;
  updatedAt: string;
  /** The check run that failed first (a re-run's results have higher ids). */
  failedRunId: number | null;
  /** How the failure is being confirmed: a re-run, or the next commit on the branch. */
  confirmBy: 'rerun' | 'next' | null;
  /** A merge-queue group that landed together (more than one PR: no single PR to blame). */
  groupPrs: number[] | null;
}

export type NewWatch = Pick<MergeWatch, 'project' | 'pr' | 'title' | 'mergeSha' | 'beforeSha' | 'mergedAt' | 'auto'>;

const OPEN: WatchStatus[] = ['watching', 'rerun_requested', 'reverting', 'revert_open'];

const COLS: [keyof MergeWatch, string][] = [
  ['title', 'title'], ['mergeSha', 'merge_sha'], ['beforeSha', 'before_sha'], ['mergedAt', 'merged_at'], ['auto', 'auto'],
  ['status', 'status'], ['check', 'check_name'], ['runUrl', 'run_url'], ['revertPr', 'revert_pr'], ['revertSha', 'revert_sha'],
  ['autoMerge', 'auto_merge'], ['revertOpenedAt', 'revert_opened_at'], ['reason', 'reason'], ['updatedAt', 'updated_at'],
  ['failedRunId', 'failed_run_id'], ['confirmBy', 'confirm_by'], ['groupPrs', 'group_prs'],
];
const NUMS = new Set<keyof MergeWatch>(['revertPr', 'failedRunId']);
const BOOLS = new Set<keyof MergeWatch>(['auto', 'autoMerge']);

function fromRow(r: any): MergeWatch {
  const w: any = { project: r.project, pr: Number(r.pr) };
  for (const [k, c] of COLS) {
    const v = r[c];
    w[k] = BOOLS.has(k) ? Boolean(Number(v)) : NUMS.has(k) ? (v == null ? null : Number(v)) : k === 'groupPrs' ? (v ? JSON.parse(v) : null) : (v ?? null);
  }
  return w as MergeWatch;
}

export class RevertStore {
  private db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async get(project: string, pr: number): Promise<MergeWatch | null> {
    const r = (await this.db.query<any>('SELECT * FROM merge_watch WHERE project = $1 AND pr = $2', [project, pr]))[0];
    return r ? fromRow(r) : null;
  }

  /** Starts a watch; false when this merge is already watched (one watch per merge). */
  async start(w: NewWatch): Promise<boolean> {
    const rows = await this.db.query<any>(
      `INSERT INTO merge_watch (project, pr, title, merge_sha, before_sha, merged_at, auto, status, auto_merge, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'watching', 0, $8) ON CONFLICT (project, pr) DO NOTHING RETURNING pr`,
      [w.project, w.pr, w.title, w.mergeSha, w.beforeSha, w.mergedAt, w.auto ? 1 : 0, new Date().toISOString()],
    );
    return rows.length > 0;
  }

  async update(project: string, pr: number, patch: Partial<MergeWatch>): Promise<void> {
    const sets: string[] = [];
    const args: unknown[] = [project, pr];
    const all: Partial<MergeWatch> = { ...patch, updatedAt: patch.updatedAt ?? new Date().toISOString() };
    for (const [k, c] of COLS) {
      if (!(k in all)) continue;
      const v = (all as any)[k];
      args.push(BOOLS.has(k) ? (v ? 1 : 0) : k === 'groupPrs' ? (v ? JSON.stringify(v) : null) : v);
      sets.push(`${c} = $${args.length}`);
    }
    await this.db.query(`UPDATE merge_watch SET ${sets.join(', ')} WHERE project = $1 AND pr = $2`, args);
  }

  /** Moves a watch from one status to another only if it is still in the first: false when another job got there first. */
  async claim(project: string, pr: number, from: WatchStatus, to: WatchStatus): Promise<boolean> {
    const rows = await this.db.query<any>(
      'UPDATE merge_watch SET status = $4, updated_at = $5 WHERE project = $1 AND pr = $2 AND status = $3 RETURNING pr',
      [project, pr, from, to, new Date().toISOString()],
    );
    return rows.length > 0;
  }

  /** Watches still in progress. */
  async open(project?: string): Promise<MergeWatch[]> {
    const args: unknown[] = [...OPEN];
    let sql = `SELECT * FROM merge_watch WHERE status IN (${OPEN.map((_, i) => `$${i + 1}`).join(', ')})`;
    if (project) {
      args.push(project);
      sql += ` AND project = $${args.length}`;
    }
    return (await this.db.query<any>(`${sql} ORDER BY merged_at, pr`, args)).map(fromRow);
  }

  async recent(project?: string, limit = 50): Promise<MergeWatch[]> {
    const rows = project
      ? await this.db.query<any>('SELECT * FROM merge_watch WHERE project = $1 ORDER BY updated_at DESC, pr DESC LIMIT $2', [project, limit])
      : await this.db.query<any>('SELECT * FROM merge_watch ORDER BY updated_at DESC, pr DESC LIMIT $1', [limit]);
    return rows.map(fromRow);
  }

  async byRevertPr(project: string, revertPr: number): Promise<MergeWatch | null> {
    const r = (await this.db.query<any>('SELECT * FROM merge_watch WHERE project = $1 AND revert_pr = $2', [project, revertPr]))[0];
    return r ? fromRow(r) : null;
  }
}
