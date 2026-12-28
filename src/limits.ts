// What is left of a subscription plan. Claude Code prints it while it runs (`rate_limit_event`), so
// each run's last reading is kept: nothing extra is asked of the provider and no token is used for it.
// A reading is for the whole account, not for one project.

import type { Db } from './db.ts';

export type LimitWindow = '5h' | 'week';

export interface LimitReading {
  window: LimitWindow;
  /** Whole percent of the window used. */
  used: number;
  resetsAt: string;
}

export interface StoredReading extends LimitReading {
  at: string;
}

const NAMES: Record<string, LimitWindow> = { five_hour: '5h', seven_day: 'week' };
const KEEP_DAYS = 60;

/** The readings in one line of Claude Code's stream-json output; none for any other line. */
export function claudeLimits(line: string): LimitReading[] {
  let info: any;
  try {
    const v = JSON.parse(line);
    if (v?.type !== 'rate_limit_event') return [];
    info = v.rate_limit_info;
  } catch {
    return [];
  }
  if (!info || typeof info !== 'object') return [];
  const one = (name: string, w: any): LimitReading[] => {
    const window = NAMES[name];
    // A refusal may carry no figure: it can only mean there is nothing left.
    const share = typeof w?.utilization === 'number' ? w.utilization : w?.status === 'rejected' ? 1 : null;
    const reset = Number(w?.resetsAt);
    if (!window || share === null || !Number.isFinite(reset) || reset <= 0) return [];
    return [{ window, used: Math.min(100, Math.max(0, Math.round(share * 100))), resetsAt: new Date(reset * 1000).toISOString() }];
  };
  // `unifiedWindows` has both windows and is not documented; the documented fields describe one.
  const both = Object.entries(info.unifiedWindows ?? {}).flatMap(([name, w]) => one(name, w));
  return both.length ? both : one(String(info.rateLimitType), info);
}

export class LimitStore {
  private db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async record(runner: string, readings: LimitReading[], at = new Date().toISOString()): Promise<void> {
    if (!readings.length) return;
    for (const r of readings) {
      await this.db.query('INSERT INTO plan_limits (runner, span, used, resets_at, at) VALUES ($1, $2, $3, $4, $5)', [runner, r.window, r.used, r.resetsAt, at]);
    }
    await this.db.query('DELETE FROM plan_limits WHERE at < $1', [new Date(Date.parse(at) - KEEP_DAYS * 86400_000).toISOString()]);
  }

  /** An agent's readings, oldest first. */
  async of(runner: string): Promise<StoredReading[]> {
    const rows = await this.db.query<any>('SELECT span, used, resets_at, at FROM plan_limits WHERE runner = $1 ORDER BY at', [runner]);
    return rows.map((r) => ({ window: r.span, used: Number(r.used), resetsAt: r.resets_at, at: r.at }));
  }
}
