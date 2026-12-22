// Enforcement switches: which tiers auto-merge, the kill switches, and drop-backs.
// Kept in the shared database (cursors table) so every replica agrees, and every
// change is also a hash-chained ledger event.

import type { Ledger } from '../ledger.ts';
import { buildReport, type ProjectReport } from '../outcomes.ts';
import type { Policy } from '../policy.ts';
import type { Tier } from '../types.ts';

export type AutoTier = 'low' | 'medium';
export interface DashboardApproval {
  sha: string;
  by: string;
  at: string;
}

/** A merge GitHub refused: at which head, why, how often, and whether another try is queued. */
export interface MergeRefusal {
  sha: string;
  message: string;
  tries: number;
  retrying: boolean;
}

export type AutoAction = 'merged' | 'enqueued' | 'auto_merge_enabled';

export interface KillState {
  on: boolean;
  scope?: 'env' | 'global' | 'project';
  by?: string;
  at?: string;
}

export interface DropBack {
  tier: Tier;
  at: string;
  why: string;
  pr: number;
}

export class EnforceState {
  private ledger: Ledger;
  private env: Record<string, string | undefined>;

  constructor(ledger: Ledger, env: Record<string, string | undefined> = process.env) {
    this.ledger = ledger;
    this.env = env;
  }

  /** Small per-project memory for the enforcer (armed auto-merges, branch updates). */
  async cursor(key: string): Promise<string | null> {
    return this.get(key);
  }

  async setCursor(key: string, value: string | null): Promise<void> {
    if (value === null) await this.ledger.db.query('DELETE FROM cursors WHERE key = $1', [key]);
    else await this.set(key, value);
  }

  private async get(key: string): Promise<string | null> {
    const r = (await this.ledger.db.query<{ value: string }>('SELECT value FROM cursors WHERE key = $1', [key]))[0];
    return r ? r.value : null;
  }

  private async set(key: string, value: string): Promise<void> {
    await this.ledger.db.query('INSERT INTO cursors (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, value]);
  }

  private async json<T>(key: string, fallback: T): Promise<T> {
    const v = await this.get(key);
    return v ? (JSON.parse(v) as T) : fallback;
  }

  /** A person's "Approve and merge" from the dashboard, bound to the head they approved. */
  async approval(project: string, pr: number): Promise<DashboardApproval | null> {
    const raw = await this.cursor(`enforce:approved:${project}:${pr}`);
    return raw ? (JSON.parse(raw) as DashboardApproval) : null;
  }

  async setApproval(project: string, pr: number, a: DashboardApproval | null): Promise<void> {
    await this.setCursor(`enforce:approved:${project}:${pr}`, a ? JSON.stringify(a) : null);
  }

  /** GitHub's last refusal to merge this PR, until it merges or someone asks again. */
  async refusal(project: string, pr: number): Promise<MergeRefusal | null> {
    const raw = await this.cursor(`enforce:refused:${project}:${pr}`);
    return raw ? (JSON.parse(raw) as MergeRefusal) : null;
  }

  async setRefusal(project: string, pr: number, r: MergeRefusal | null): Promise<void> {
    await this.setCursor(`enforce:refused:${project}:${pr}`, r ? JSON.stringify(r) : null);
  }

  async tiersOn(project: string): Promise<Set<AutoTier>> {
    const out = new Set<AutoTier>();
    for (const t of ['low', 'medium'] as const) if ((await this.get(`enforce:tier:${project}:${t}`)) === 'on') out.add(t);
    return out;
  }

  /**
   * Switches a tier. Turning one on needs graduation (or `force`), and is refused for `high`
   * and for tiers the repo policy keeps human.
   */
  async setTier(
    project: string,
    tier: Tier,
    on: boolean,
    by: string,
    o: { force?: boolean; policy?: Policy; graduates?: boolean } = {},
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (on) {
      if (tier === 'high') return { ok: false, reason: 'the high tier never auto-merges' };
      if (o.policy && o.policy.autoMerge[tier] !== 'auto') {
        return { ok: false, reason: `the repo policy keeps ${tier} human (auto_merge.${tier}: human); change the policy first` };
      }
      if (!o.graduates && !o.force) return { ok: false, reason: `the ${tier} tier has not graduated yet; see the graduation report, or use --force` };
    }
    await this.set(`enforce:tier:${project}:${tier}`, on ? 'on' : 'off');
    if (on) await this.set(`enforce:dropped:${project}`, JSON.stringify((await this.dropBacks(project)).filter((d) => d.tier !== tier)));
    await this.ledger.recordEvent(project, on ? 'enforce.tier_on' : 'enforce.tier_off', { tier, by, ...(on && o.force && !o.graduates ? { forced: true } : {}) });
    return { ok: true };
  }

  async killed(project: string): Promise<KillState> {
    if (/^(1|true|on|yes)$/i.test(this.env.MASNA_KILL_SWITCH ?? '')) return { on: true, scope: 'env' };
    const g = await this.json<KillState | null>('enforce:kill:*', null);
    if (g?.on) return { ...g, scope: 'global' };
    const p = await this.json<KillState | null>(`enforce:kill:${project}`, null);
    if (p?.on) return { ...p, scope: 'project' };
    return { on: false };
  }

  async setKill(project: string | '*', on: boolean, by: string): Promise<void> {
    await this.set(`enforce:kill:${project}`, JSON.stringify({ on, by, at: new Date().toISOString() }));
    await this.ledger.recordEvent(project === '*' ? '*' : project, on ? 'enforce.kill_on' : 'enforce.kill_off', { scope: project === '*' ? 'global' : 'project', by });
  }

  /** Sends a tier back to needing a person. Returns false when it was already off. */
  async dropBack(project: string, tier: Tier, why: string, pr: number): Promise<boolean> {
    if (tier === 'high' || !(await this.tiersOn(project)).has(tier)) return false;
    const at = new Date().toISOString();
    await this.set(`enforce:tier:${project}:${tier}`, 'off');
    await this.set(`enforce:since:${project}:${tier}`, at);
    await this.set(`enforce:dropped:${project}`, JSON.stringify([...(await this.dropBacks(project)), { tier, at, why, pr }]));
    await this.ledger.recordEvent(project, 'enforce.drop_back', { tier, why, pr });
    return true;
  }

  /** Drop-backs not yet answered by switching the tier on again (for banners). */
  async dropBacks(project: string): Promise<DropBack[]> {
    return this.json<DropBack[]>(`enforce:dropped:${project}`, []);
  }

  /** When the tier last dropped back: graduation counts only decisions after this. */
  async since(project: string, tier: Tier): Promise<string | null> {
    return this.get(`enforce:since:${project}:${tier}`);
  }

  async markAuto(project: string, pr: number, _action: AutoAction): Promise<void> {
    const list = await this.json<number[]>(`enforce:auto:${project}`, []);
    if (!list.includes(pr)) await this.set(`enforce:auto:${project}`, JSON.stringify([...list, pr]));
  }

  async unmarkAuto(project: string, pr: number): Promise<void> {
    const list = await this.json<number[]>(`enforce:auto:${project}`, []);
    if (list.includes(pr)) await this.set(`enforce:auto:${project}`, JSON.stringify(list.filter((n) => n !== pr)));
  }

  async autoMerged(project: string): Promise<Set<number>> {
    return new Set(await this.json<number[]>(`enforce:auto:${project}`, []));
  }
}

/** The graduation report as enforce sees it: counted from each tier's last drop-back, without auto-merged PRs as "settled". */
export async function graduationReport(ledger: Ledger, state: EnforceState, project: string): Promise<ProjectReport> {
  const since: Partial<Record<Tier, string>> = {};
  for (const t of ['low', 'medium'] as const) {
    const s = await state.since(project, t);
    if (s) since[t] = s;
  }
  return buildReport(project, await ledger.latestDecisions(project), await ledger.outcomes(project), { since, autoMerged: await state.autoMerged(project) });
}
