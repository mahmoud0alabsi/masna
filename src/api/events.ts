// Live updates for the dashboard. Writes happen in this process, in the CLI, and in other
// replicas sharing the database, so instead of hooks at every write site one watcher reads
// cheap change markers from the database every few seconds (and right away after a
// dashboard action) and tells subscribers what moved. Browsers get it as Server-Sent Events.

import type http from 'node:http';
import type { Db } from '../db.ts';
import type { LiveEvent } from './types.ts';

const PERIOD_MS = 3000;
const HEARTBEAT_MS = 25_000;
const MAX_EVENTS_PER_CHECK = 200;

interface Markers {
  seq: number;
  runs: string;
  jobs: string;
}

export class ChangeWatcher {
  private readonly db: Db;
  private readonly periodMs: number;
  private markers: Markers | null = null;
  private readonly subs = new Set<(e: LiveEvent) => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<LiveEvent[]> | null = null;
  private again = false;
  private readonly streams = new Set<() => void>();

  constructor(d: { db: Db; periodMs?: number }) {
    this.db = d.db;
    this.periodMs = d.periodMs ?? PERIOD_MS;
  }

  get subscribers(): number {
    return this.subs.size;
  }

  start(): void {
    if (this.timer) return;
    void this.nudge();
    this.timer = setInterval(() => void this.nudge(), this.periodMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Ends every open event stream (on shutdown, so the server can close at once). */
  endStreams(): void {
    for (const end of [...this.streams]) end();
  }

  /** Registers a stream's end function; returns the unregister. */
  track(end: () => void): () => void {
    this.streams.add(end);
    return () => {
      this.streams.delete(end);
    };
  }

  subscribe(fn: (e: LiveEvent) => void): () => void {
    this.subs.add(fn);
    return () => {
      this.subs.delete(fn);
    };
  }

  /** Tells subscribers something that is not in the database (the progress of setup work). */
  tell(e: LiveEvent): void {
    for (const fn of this.subs) fn(e);
  }

  /** Checks now and delivers to subscribers. At most one check runs at a time; a nudge during one runs another after it. */
  async nudge(): Promise<void> {
    if (this.running) {
      this.again = true;
      await this.running;
      return;
    }
    do {
      this.again = false;
      this.running = this.check();
      try {
        for (const e of await this.running) for (const fn of this.subs) fn(e);
      } catch {
        // a failed read is retried on the next tick
      } finally {
        this.running = null;
      }
    } while (this.again);
  }

  /** Reads the markers and returns what changed since the last check. The first check only records. */
  async check(): Promise<LiveEvent[]> {
    const [seqRow] = await this.db.query<any>('SELECT MAX(seq) AS seq FROM events');
    const [runsRow] = await this.db.query<any>('SELECT MAX(id) AS id, COUNT(ended_at) AS ended FROM agent_runs');
    const [jobsRow] = await this.db.query<any>('SELECT MAX(id) AS id, MAX(updated_at) AS at FROM jobs');
    const byStatus = await this.db.query<any>('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status ORDER BY status');
    const now: Markers = {
      seq: Number(seqRow?.seq ?? 0),
      runs: `${runsRow?.id ?? 0}/${runsRow?.ended ?? 0}`,
      jobs: `${jobsRow?.id ?? 0}/${jobsRow?.at ?? ''}/${byStatus.map((r) => `${r.status}:${r.n}`).join(',')}`,
    };
    const before = this.markers;
    this.markers = now;
    if (!before) return [];
    const out: LiveEvent[] = [];
    if (now.seq > before.seq) {
      const rows = await this.db.query<any>(
        'SELECT seq, project, type, payload FROM events WHERE seq > $1 ORDER BY seq LIMIT $2',
        [before.seq, MAX_EVENTS_PER_CHECK],
      );
      for (const r of rows) {
        let pl: any = {};
        try {
          pl = JSON.parse(r.payload);
        } catch {
          // keep the event without pr/task
        }
        out.push({
          type: r.type,
          project: r.project === '*' ? null : r.project,
          pr: typeof pl?.pr === 'number' ? pl.pr : typeof pl?.prNumber === 'number' ? pl.prNumber : undefined,
          task: typeof pl?.task === 'number' ? pl.task : undefined,
        });
      }
      // More than one batch behind: the rest is skipped (the marker is already at the newest event),
      // so the next check is current; a client refetches on any change anyway.
    }
    if (now.runs !== before.runs) out.push({ type: 'runs', project: null });
    if (now.jobs !== before.jobs) out.push({ type: 'jobs', project: null });
    return out;
  }
}

/** Streams the watcher's events to one browser until it disconnects. */
export function serveEvents(req: http.IncomingMessage, res: http.ServerResponse, w: ChangeWatcher, heartbeatMs = HEARTBEAT_MS): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Accel-Buffering': 'no',
    'X-Content-Type-Options': 'nosniff',
    Connection: 'keep-alive',
  });
  res.write('retry: 3000\n\n');
  const off = w.subscribe((e) => {
    res.write(`event: change\ndata: ${JSON.stringify(e)}\n\n`);
  });
  const hb = setInterval(() => res.write(': hb\n\n'), heartbeatMs);
  hb.unref();
  let untrack = () => {};
  const close = () => {
    off();
    untrack();
    clearInterval(hb);
  };
  untrack = w.track(() => {
    close();
    res.end();
  });
  req.on('close', close);
  res.on('close', close);
}
