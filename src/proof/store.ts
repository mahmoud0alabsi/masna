// Proof of work records: one per task and PR write, the latest one shown.
import type { Db } from '../db.ts';
import type { Deviation } from '../tasks/types.ts';
import type { ChecklistRow } from './checklist.ts';
import type { TestCounts, TestFileNames } from './receipt.ts';

export interface Receipt {
  command: string | null;
  ok: boolean;
  exitCode: number;
  seconds: number;
  counts: TestCounts | null;
  /** Why the command succeeded without testing anything. Missing on records from before it was kept. */
  skipped?: string | null;
  /** `byFile` is missing on records from before it was kept. */
  changedTests: { files: string[]; names: string[]; byFile?: TestFileNames[] };
  tail: string;
  testedTree: string;
  changedByTests: string[];
}

export interface ProofShot {
  page: string;
  width: number;
  side: 'before' | 'after';
  /** Path on the masna/proof branch. */
  path: string;
}

export interface Proof {
  taskId: number;
  /** The commit the tests ran on; null when the pushed commit differs from the tested tree. */
  commit: string | null;
  receipt: Receipt | null;
  checklist: ChecklistRow[] | null;
  hasSteps: boolean;
  deviations: Deviation[];
  /** The visual check. Records from before it measured anything have only `shots`. */
  screenshots: { shots: ProofShot[]; problems?: { view: string; text: string }[]; notes?: string[]; checked?: number } | { error: string } | null;
  createdAt: string;
}

export class ProofStore {
  private db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async save(p: Proof): Promise<void> {
    await this.db.query('INSERT INTO proof (task_id, commit_sha, created_at, body) VALUES ($1, $2, $3, $4)', [p.taskId, p.commit, p.createdAt, JSON.stringify(p)]);
  }

  async latest(taskId: number): Promise<Proof | null> {
    const r = (await this.db.query<any>('SELECT body FROM proof WHERE task_id = $1 ORDER BY id DESC LIMIT 1', [taskId]))[0];
    return r ? (JSON.parse(r.body) as Proof) : null;
  }
}
