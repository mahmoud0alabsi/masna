// Minimal async SQL layer with two backends:
//  - SQLite (built into Node): zero-setup default for one machine / trials.
//  - Postgres: shared team deployment (MASNA_DATABASE_URL), via `pg`.
// SQL is written once with $1, $2 placeholders and portable syntax
// (ON CONFLICT, RETURNING). Only the schema DDL differs per backend.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Row = Record<string, any>;

export interface Db {
  readonly kind: 'sqlite' | 'postgres';
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs fn atomically. `lockKey` serializes writers that must not interleave (e.g. the hash chain). */
  transaction<T>(fn: (tx: Db) => Promise<T>, lockKey?: number): Promise<T>;
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------
// SQLite

export class SqliteDb implements Db {
  readonly kind = 'sqlite' as const;
  private db: DatabaseSync;
  private chain: Promise<unknown> = Promise.resolve();
  private file: string;

  constructor(file: string) {
    this.file = file;
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  }

  /** Converts $1-style placeholders to SQLite's ?1 numbered parameters. */
  private sql(s: string): string {
    return s.replace(/\$(\d+)/g, '?$1');
  }

  async query<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
    const stmt = this.db.prepare(this.sql(sql));
    const args = params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p === undefined ? null : p)) as any[];
    if (/^\s*(select|with)\b/i.test(sql) || /\breturning\b/i.test(sql)) return stmt.all(...args) as T[];
    stmt.run(...args);
    return [];
  }

  /** A whole copy of the database next to it, as `<file>.<suffix>`; one already there is kept. */
  async keepCopy(suffix: string): Promise<void> {
    const to = `${this.file}.${suffix}`;
    if (this.file === ':memory:' || fs.existsSync(to)) return;
    const part = `${to}.${process.pid}`;
    fs.rmSync(part, { force: true });
    this.db.exec(`VACUUM INTO '${part.replaceAll("'", "''")}'`);
    fs.renameSync(part, to);
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    // One connection: serialize transactions so awaits inside fn can't interleave.
    const run = async () => {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const out = await fn(this);
        this.db.exec('COMMIT');
        return out;
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

// ---------------------------------------------------------------------------
// Postgres (works with a `pg` Pool or anything with the same query shape, e.g. PGlite)

export interface PgLike {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export class PostgresDb implements Db {
  readonly kind = 'postgres' as const;
  private client: PgLike;
  private begin: () => Promise<{ q: PgLike; done: (ok: boolean) => Promise<void> }>;
  private onClose: () => Promise<void>;

  constructor(opts: {
    client: PgLike;
    begin: () => Promise<{ q: PgLike; done: (ok: boolean) => Promise<void> }>;
    close?: () => Promise<void>;
  }) {
    this.client = opts.client;
    this.begin = opts.begin;
    this.onClose = opts.close ?? (async () => {});
  }

  async query<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.client.query(sql, params.map((p) => (p === undefined ? null : p)))).rows as T[];
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>, lockKey?: number): Promise<T> {
    const { q, done } = await this.begin();
    const tx = new PostgresDb({ client: q, begin: this.begin });
    try {
      if (lockKey !== undefined) await q.query('SELECT pg_advisory_xact_lock($1)', [lockKey]);
      const out = await fn(tx);
      await done(true);
      return out;
    } catch (e) {
      await done(false);
      throw e;
    }
  }

  async close(): Promise<void> {
    await this.onClose();
  }

  /** Real Postgres via node-postgres. */
  static async connect(url: string): Promise<PostgresDb> {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    return new PostgresDb({
      client: pool,
      begin: async () => {
        const c = await pool.connect();
        await c.query('BEGIN');
        return {
          q: c,
          done: async (ok) => {
            try {
              await c.query(ok ? 'COMMIT' : 'ROLLBACK');
            } finally {
              c.release();
            }
          },
        };
      },
      close: () => pool.end(),
    });
  }
}

/** MASNA_DATABASE_URL=postgres://… for a shared team database; otherwise a local SQLite file. */
export async function openDb(home: string): Promise<Db> {
  const url = process.env.MASNA_DATABASE_URL;
  if (url) return PostgresDb.connect(url);
  return new SqliteDb(process.env.MASNA_DB ?? path.join(home, 'ledger.db'));
}
