// Live updates: one EventSource on /api/events; each view refetches when an event concerns it.

import type { LiveEvent } from '@api/types.ts';

export type Scope = { project?: string; pr?: number; task?: number; runs?: boolean; jobs?: boolean };

export function affects(e: LiveEvent, s: Scope): boolean {
  if (e.type === 'runs') return Boolean(s.runs);
  if (e.type === 'jobs') return Boolean(s.jobs);
  if (e.project === null) return true;
  if (s.project !== undefined && s.project !== e.project) return false;
  if (s.pr !== undefined && e.pr !== undefined && e.pr !== s.pr) return false;
  if (s.task !== undefined && e.task !== undefined && e.task !== s.task) return false;
  return true;
}

export interface SourceLike {
  addEventListener(type: string, fn: (e: { data?: string }) => void): void;
  close(): void;
}

export type LiveMessage = LiveEvent | 'reconnected';

export class LiveHub {
  private source: SourceLike | null = null;
  private readonly subs = new Set<(m: LiveMessage) => void>();
  private readonly make: (url: string) => SourceLike;

  constructor(make: (url: string) => SourceLike) {
    this.make = make;
  }

  subscribe(fn: (m: LiveMessage) => void): () => void {
    this.subs.add(fn);
    return () => {
      this.subs.delete(fn);
    };
  }

  start(url: string): void {
    if (this.source) return;
    const src = this.make(url);
    this.source = src;
    let broken = false;
    src.addEventListener('error', () => {
      broken = true; // EventSource reconnects by itself (retry: 3000 from the server)
    });
    src.addEventListener('open', () => {
      if (broken) this.emit('reconnected');
      broken = false;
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
    this.source?.close();
    this.source = null;
  }

  private emit(m: LiveMessage): void {
    for (const fn of [...this.subs]) fn(m);
  }
}
