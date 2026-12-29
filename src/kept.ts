// What the dashboard reads from GitHub, kept so a page never waits for an answer Masna already has:
// the last one is given at once and read again behind it, and the open pages hear when it changed.
// Kept in the database too, so a restart does not start over. Only views use this: what Masna decides
// (the gate, merges, agent runs) always reads GitHub itself.

import type { Db } from './db.ts';

/** A value this old is no longer shown once GitHub has stopped answering for it. */
const GIVE_UP_MS = 10 * 60_000;
/** Kept answers not read from GitHub for this long are thrown away. */
const FORGET_MS = 30 * 24 * 3600_000;
/** Answers held in memory; the rest come back from the database. */
const KEEP_MOST = 200;
/** And no more text than this: a few large diffs add up. */
const KEEP_TEXT = 48 * 1024 * 1024;

export interface KeptOptions<T> {
  /** Older than this, it is read again behind the answer. */
  freshMs: number;
  /** How long to wait when nothing is kept yet. */
  waitMs: number;
  /** After a failed read, how long before the next (default: freshMs, at most a minute). */
  retryMs?: number;
  /** True for an answer that cannot change any more: never read again. */
  final?: (value: T) => boolean;
  /** What the answer is about, for the pages that show it. */
  about: { project: string; pr?: number };
  now?: number;
}

/** Nothing is kept yet and GitHub has not answered; the pages are told when it does. */
export class Late extends Error {}

export type KeptAnswer<T> = { value: T } | { error: Error };

interface Entry {
  value?: { v: unknown };
  json?: string;
  at: number;
  failed?: { at: number; error: Error };
  pending?: Promise<void>;
  /** Someone was answered without this value, or with an older one: say when it changes. */
  owed: boolean;
}

export class KeptReads {
  /** Set by the server: an answer a page already has is out of date. */
  onChanged: (about: { project: string; pr?: number }) => void = () => {};
  private readonly db: Db;
  private readonly entries = new Map<string, Entry>();
  private pruned = false;

  constructor(db: Db) {
    this.db = db;
  }

  async get<T>(key: string, read: () => Promise<T>, o: KeptOptions<T>): Promise<KeptAnswer<T>> {
    const now = o.now ?? Date.now();
    const e = await this.entry(key, now);
    const retryMs = o.retryMs ?? Math.min(o.freshMs, 60_000);
    const resting = e.failed !== undefined && now - e.failed.at < retryMs;
    const kept = e.value && !(e.failed && now - e.at >= GIVE_UP_MS && !o.final?.(e.value.v as T)) ? e.value : undefined;
    if (kept) {
      if (!resting && !o.final?.(kept.v as T) && now - e.at >= o.freshMs) {
        e.owed = true;
        void this.refresh(key, e, read, o, now);
      }
      return { value: kept.v as T };
    }
    if (resting) return { error: e.failed!.error };
    const pending = this.refresh(key, e, read, o, now);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), o.waitMs);
      timer.unref?.();
    });
    const first = await Promise.race([pending.then(() => 'read' as const), late]);
    clearTimeout(timer);
    if (first === 'late') {
      e.owed = true;
      return { error: new Late('GitHub did not answer in time') };
    }
    return e.failed ? { error: e.failed.error } : { value: e.value!.v as T };
  }

  /** The next ask reads it from GitHub: Masna itself just changed it. */
  async forget(key: string): Promise<void> {
    this.entries.delete(key);
    await this.db.query('DELETE FROM kept_reads WHERE key = $1', [key]);
  }

  private async entry(key: string, now: number): Promise<Entry> {
    let e = this.entries.get(key);
    if (!e) {
      if (!this.pruned) {
        this.pruned = true;
        await this.db.query('DELETE FROM kept_reads WHERE at < $1', [new Date(Date.now() - FORGET_MS).toISOString()]);
      }
      const [row] = await this.db.query<{ value: string; at: string }>('SELECT value, at FROM kept_reads WHERE key = $1', [key]);
      // Another ask may have made the entry while the database was read.
      e = this.entries.get(key);
      if (!e) e = row ? { value: JSON.parse(row.value), json: row.value, at: Date.parse(row.at), owed: false } : { at: now, owed: false };
    }
    this.entries.delete(key);
    this.entries.set(key, e);
    // The oldest go first: a Map keeps the order things were put in.
    let text = 0;
    for (const kept of this.entries.values()) text += kept.json?.length ?? 0;
    for (const [k, kept] of this.entries) {
      if (k === key || (this.entries.size <= KEEP_MOST && text <= KEEP_TEXT)) break;
      text -= kept.json?.length ?? 0;
      this.entries.delete(k);
    }
    return e;
  }

  /** One read at a time for a key; asks that come meanwhile share it. */
  private refresh<T>(key: string, e: Entry, read: () => Promise<T>, o: KeptOptions<T>, now: number): Promise<void> {
    e.pending ??= (async () => {
      const started = Date.now();
      // Time as the caller tells it (tests), moved on by how long the read took.
      const done = () => now + (Date.now() - started);
      try {
        const v = await read();
        const json = JSON.stringify({ v });
        const changed = json !== e.json;
        e.value = { v };
        e.json = json;
        e.at = done();
        e.failed = undefined;
        if (this.entries.get(key) !== e) return;
        if (changed && e.owed) this.onChanged(o.about);
        e.owed = false;
        await this.db.query('INSERT INTO kept_reads (key, value, at) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at', [key, json, new Date(e.at).toISOString()]);
      } catch (error) {
        // Also a database closed under a late read: the answer is simply not kept.
        e.failed = { at: done(), error: error as Error };
        // A page is waiting for a first answer: it asks again and is told why there is none. Not for
        // reads that start again at once, which would then go round.
        if (e.owed && !e.value && o.retryMs !== 0 && this.entries.get(key) === e) {
          e.owed = false;
          this.onChanged(o.about);
        }
      } finally {
        e.pending = undefined;
      }
    })();
    return e.pending;
  }
}
