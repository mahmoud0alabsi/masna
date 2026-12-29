// What Masna is doing now, for the menu bar: read from the dashboard's own API and kept current by
// its live events.

// The parts of the API's answers this reads (src/api/types.ts; test/desktop.test.ts keeps them equal).
export interface ProjectAnswer {
  id: string;
  mode: string;
  killed: boolean;
  killScope?: string;
  signals: { needsYou: number; brokeMain: number };
}
export interface QueueAnswer {
  slots: { lane: string; job: object | null }[];
  agents: { project: string; taskId: number; title: string; role: string }[];
}
export interface ItemsAnswer {
  project: string;
  items: { id: string; kind: string; signal: string; title: string; subtitle: string; pr?: number; task?: number; num?: number }[];
}

/** Something waiting for the person, and the dashboard page that shows it. */
export interface Need {
  /** The same thing in the same state keeps its key, so it is announced once. */
  key: string;
  project: string;
  text: string;
  path: string;
}

export interface Status {
  /** starting: no answer yet. down: nothing answers. signed-out: a Masna the app joined asks for its password. */
  state: 'starting' | 'up' | 'down' | 'signed-out';
  /** An agent job runs: stopping now would make it start that step again. */
  working: boolean;
  agents: { text: string; path: string }[];
  needs: Need[];
  /** Stopping auto-merges everywhere; null when no project merges by itself. env = held by MASNA_KILL_SWITCH. */
  autoMerge: 'on' | 'stopped' | 'env' | null;
}

export const DOWN: Status = { state: 'down', working: false, agents: [], needs: [], autoMerge: null };
export const STARTING: Status = { ...DOWN, state: 'starting' };
const SIGNED_OUT: Status = { ...DOWN, state: 'signed-out' };

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const page = (project: string, kind: 'tasks' | 'prs', n: number) => `/p/${encodeURIComponent(project)}/${kind}/${n}`;
/** The Queue: a section of the dashboard's settings for this computer (dashboard/lib/route.ts). */
export const QUEUE_PAGE = '/settings#queue';

/** What waits for a person in one project. */
export function needsOf(v: ItemsAnswer): Need[] {
  const out: Need[] = [];
  for (const i of v.items) {
    if (i.signal !== 'needs_person' && i.signal !== 'broke_main') continue;
    const key = `${v.project} ${i.id} ${i.signal} ${i.subtitle}`;
    if (i.kind === 'task' && i.task !== undefined) {
      const text = i.subtitle.startsWith('stuck') ? `Stuck: ${i.title}` : `Approve the plan: ${i.title}`;
      out.push({ key, project: v.project, text, path: page(v.project, 'tasks', i.num ?? i.task) });
    } else if (i.pr !== undefined) {
      const text = i.signal === 'broke_main' ? `Broke main: ${i.title}` : `Look at PR #${i.pr}: ${i.title}`;
      out.push({ key, project: v.project, text, path: page(v.project, 'prs', i.pr) });
    }
  }
  return out;
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Masna answered ${status}`);
    this.status = status;
  }
}

export async function readStatus(origin: string, fetchFn: Fetch): Promise<Status> {
  const get = async <T>(path: string): Promise<T> => {
    const r = await fetchFn(origin + path, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new HttpError(r.status);
    return (await r.json()) as T;
  };
  try {
    const [projects, queue] = await Promise.all([get<ProjectAnswer[]>('/api/projects'), get<QueueAnswer>('/api/queue')]);
    const waiting = projects.filter((p) => p.signals.needsYou || p.signals.brokeMain);
    const views = await Promise.all(waiting.map((p) => get<ItemsAnswer>(`/api/projects/${encodeURIComponent(p.id)}/orchestration`)));
    const merging = projects.filter((p) => p.mode === 'enforce');
    const scope = (s: string) => merging.some((p) => p.killed && p.killScope === s);
    return {
      state: 'up',
      working: queue.slots.some((s) => s.lane === 'agents' && s.job),
      agents: queue.agents.map((a) => ({ text: `${a.title} (${a.role})`, path: a.project ? page(a.project, 'tasks', a.taskId) : QUEUE_PAGE })),
      needs: views.flatMap(needsOf),
      autoMerge: !merging.length ? null : scope('env') ? 'env' : scope('global') ? 'stopped' : 'on',
    };
  } catch (e) {
    return e instanceof HttpError && e.status === 401 ? SIGNED_OUT : DOWN;
  }
}

/** Stops or resumes auto-merging in every project. An error in words, or null. */
export async function setAutoMerge(origin: string, on: boolean, fetchFn: Fetch): Promise<string | null> {
  try {
    const s = (await (await fetchFn(`${origin}/api/session`, { signal: AbortSignal.timeout(10_000) })).json()) as { csrf?: string };
    const r = await fetchFn(`${origin}/api/kill`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': s.csrf ?? '', origin },
      body: JSON.stringify({ project: '*', on: !on }),
      signal: AbortSignal.timeout(10_000),
    });
    if (r.ok) return null;
    return ((await r.json().catch(() => ({}))) as { error?: string }).error ?? `Masna answered ${r.status}.`;
  } catch {
    return 'Masna did not answer.';
  }
}

const EVERY_MS = 30_000;
/** Events come in bursts; one look covers a burst. */
const BURST_MS = 400;

/** Follows one Masna until stopped: looks when its live events say so, and every 30 seconds anyway. */
export class StatusWatcher {
  private readonly o: { origin: string; fetch: Fetch; onStatus: (s: Status) => void; everyMs?: number; burstMs?: number };
  private readonly over = new AbortController();
  private timer: NodeJS.Timeout | undefined;
  private looking: Promise<void> | null = null;
  private again = false;
  /** Whether it has an answer yet. */
  looked = false;

  constructor(o: { origin: string; fetch: Fetch; onStatus: (s: Status) => void; everyMs?: number; burstMs?: number }) {
    this.o = o;
    void this.look();
    void this.listen();
  }

  stop(): void {
    this.over.abort();
    clearTimeout(this.timer);
  }

  /** Looks now; a call during a look makes it look once more after. */
  look(): Promise<void> {
    if (this.looking) {
      this.again = true;
      return this.looking;
    }
    this.looking = (async () => {
      do {
        this.again = false;
        const s = await readStatus(this.o.origin, this.o.fetch);
        if (this.over.signal.aborted) return;
        this.looked = true;
        this.o.onStatus(s);
      } while (this.again);
    })().finally(() => {
      this.looking = null;
      this.lookIn(this.o.everyMs ?? EVERY_MS);
    });
    return this.looking;
  }

  private lookIn(ms: number): void {
    clearTimeout(this.timer);
    if (!this.over.signal.aborted) this.timer = setTimeout(() => void this.look(), ms);
  }

  private async listen(): Promise<void> {
    const { signal } = this.over;
    while (!signal.aborted) {
      try {
        const r = await this.o.fetch(`${this.o.origin}/api/events`, { signal });
        if (r.ok && r.body) {
          const text = new TextDecoder();
          for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
            if (text.decode(chunk, { stream: true }).includes('data:') && !this.looking) this.lookIn(this.o.burstMs ?? BURST_MS);
            else if (this.looking) this.again = true;
          }
          this.lookIn(this.o.burstMs ?? BURST_MS); // it ended: say so soon
        } else await r.body?.cancel();
      } catch {
        // gone or restarting: the regular look says which
      }
      if (!signal.aborted) await new Promise((next) => setTimeout(next, this.o.everyMs ?? EVERY_MS));
    }
  }
}
