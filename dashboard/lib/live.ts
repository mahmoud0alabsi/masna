// Live updates: one EventSource on /api/events; each view refetches when an event concerns it.

import type { LiveEvent } from '@api/types.ts';

export type Scope = { project?: string; pr?: number; task?: number; runs?: boolean; jobs?: boolean; setup?: boolean };

export function affects(e: LiveEvent, s: Scope): boolean {
  if (e.type === 'runs') return Boolean(s.runs);
  if (e.type === 'jobs') return Boolean(s.jobs);
  if (e.type === 'setup') return Boolean(s.setup);
  // A late answer about one repository says nothing new about this computer's setup.
  if (e.type === 'github' && s.setup && s.project === undefined) return false;
  if (e.project === null) return true;
  if (s.project !== undefined && s.project !== e.project) return false;
  if (s.pr !== undefined && e.pr !== undefined && e.pr !== s.pr) return false;
  if (s.task !== undefined && e.task !== undefined && e.task !== s.task) return false;
  return true;
}

/** A task changed state or content, as opposed to the steady news of runs, jobs and GitHub reads. */
export function movesTask(m: LiveMessage): boolean {
  return m !== 'reconnected' && m.type.startsWith('task.');
}

export interface SourceLike {
  /** 2 (CLOSED) after a non-200 answer: EventSource then never retries by itself. */
  readonly readyState?: number;
  addEventListener(type: string, fn: (e: { data?: string }) => void): void;
  close(): void;
}

export type LiveMessage = LiveEvent | 'reconnected';
type Schedule = (fn: () => void, ms: number) => void;

const FIRST_RETRY_MS = 3000;
const MAX_RETRY_MS = 30_000;

export class LiveHub {
  private source: SourceLike | null = null;
  private readonly subs = new Set<(m: LiveMessage) => void>();
  private readonly make: (url: string) => SourceLike;
  private readonly schedule: Schedule;
  private stopped = false;

  constructor(make: (url: string) => SourceLike, schedule: Schedule = (fn, ms) => void setTimeout(fn, ms)) {
    this.make = make;
    this.schedule = schedule;
  }

  subscribe(fn: (m: LiveMessage) => void): () => void {
    this.subs.add(fn);
    return () => {
      this.subs.delete(fn);
    };
  }

  start(url: string): void {
    if (this.source) return;
    this.stopped = false;
    this.open(url, false, FIRST_RETRY_MS);
  }

  private open(url: string, broken: boolean, retryMs: number): void {
    const src = this.make(url);
    this.source = src;
    src.addEventListener('error', () => {
      broken = true;
      // A network error: EventSource retries by itself (retry: 3000 from the server).
      // A 502 from a proxy or a 401 after the session ends closes it for good: reopen it ourselves.
      if (src.readyState !== 2 || this.source !== src) return;
      src.close();
      // First failure of a streak: refetch now, so an ended session reaches the sign-in page.
      if (retryMs === FIRST_RETRY_MS) this.emit('reconnected');
      this.schedule(() => {
        if (!this.stopped && this.source === src) this.open(url, true, Math.min(retryMs * 2, MAX_RETRY_MS));
      }, retryMs);
    });
    src.addEventListener('open', () => {
      // Every mounted view refetches; after a 401 that refetch sends the person to sign in.
      if (broken) this.emit('reconnected');
      broken = false;
      retryMs = FIRST_RETRY_MS;
    });
    src.addEventListener('change', (e) => {
      let m: LiveEvent;
      try {
        m = JSON.parse(e.data ?? '') as LiveEvent;
      } catch {
        return; // a malformed event is skipped; the next one or a reconnect refetches
      }
      this.emit(m);
    });
  }

  stop(): void {
    this.stopped = true;
    this.source?.close();
    this.source = null;
  }

  private emit(m: LiveMessage): void {
    for (const fn of [...this.subs]) fn(m);
  }
}
