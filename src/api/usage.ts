// The Usage view: for each agent the factory is set up to use, what is left of its plan as of the
// last run that said, the week's readings, and what Masna itself ran on it in the last 7 days.

import { agentFor, stepSetup, workflowOf } from '../config.ts';
import type { AgentKind } from '../agents/kinds.ts';
import { LimitStore } from '../limits.ts';
import { MODEL_STEPS } from '../workflow/workflow.ts';
import type { UsageAgent, UsageView } from './types.ts';
import type { ApiDeps } from './views.ts';

const DAY = 86400_000;
const SUBSCRIPTION_KEY = 'CLAUDE_CODE_OAUTH_TOKEN';

/** Each agent the projects use, with the sign-in it uses; the one that builds comes first. */
function agentsInUse(d: ApiDeps): Map<AgentKind, string> {
  const out = new Map<AgentKind, string>();
  const add = (w: { kind: AgentKind; credentialEnv: string }) => {
    if (!out.has(w.kind)) out.set(w.kind, w.credentialEnv);
  };
  for (const p of d.service.cfg.projects) {
    add(agentFor(p, 'build'));
    add(agentFor(p, 'review'));
    if (p.pipeline) {
      const { settings } = workflowOf(p);
      for (const step of MODEL_STEPS) {
        const who = stepSetup(p, settings, step);
        // The second reviewer is left out of a run when it has no key.
        if (step !== 'challenge' || (d.env ?? process.env)[who.credentialEnv]) add(who);
      }
    }
  }
  return out;
}

export async function usageView(d: ApiDeps): Promise<UsageView> {
  const now = (d.now ?? Date.now)();
  const store = new LimitStore(d.service.ledger.db);
  const since = new Date(now - 7 * DAY).toISOString();
  const agents: UsageAgent[] = [];
  for (const [id, credential] of agentsInUse(d)) {
    let readings = await store.of(id);
    // Only a subscription has figures to ask for.
    const live = id === 'claude-code' && credential === SUBSCRIPTION_KEY ? await d.plan?.() : null;
    if (live) {
      // Kept only when a figure moved, so asking each minute does not fill the table.
      const moved = live.readings.filter((r) => {
        const was = readings.findLast((x) => x.window === r.window);
        return !was || (was.at < live.at && (was.used !== r.used || was.resetsAt !== r.resetsAt));
      });
      if (moved.length) {
        await store.record(id, moved, live.at);
        readings = await store.of(id);
      }
    }
    const newest = readings.at(-1)?.at;
    const last = (window: '5h' | 'week') => readings.findLast((r) => r.window === window);
    const windows = (['5h', 'week'] as const).flatMap((w) => {
      const r = last(w);
      return r ? [{ window: w, used: r.used, resetsAt: r.resetsAt }] : [];
    });
    const week = last('week');
    const history = week ? readings.filter((r) => r.window === 'week' && r.resetsAt === week.resetsAt).map((r) => ({ at: r.at, used: r.used })) : [];
    const spent = await d.service.ledger.db.query<any>('SELECT usd FROM spend WHERE runner = $1 AND run_id IS NOT NULL AND at >= $2', [id, since]);
    agents.push({
      id,
      plan: id === 'claude-code' && (credential === SUBSCRIPTION_KEY || windows.length > 0) ? 'subscription' : 'api-key',
      readAt: live && (!newest || live.at > newest) ? live.at : (newest ?? null),
      windows,
      history,
      week: { runs: spent.length, usd: spent.reduce((sum, r) => sum + (Number(r.usd) || 0), 0) },
    });
  }
  return { agents };
}
