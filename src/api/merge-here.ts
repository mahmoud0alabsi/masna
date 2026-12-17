// "Approve and merge" from the dashboard: who may, and on which projects. A person approves the
// exact head they looked at; the enforcer merges it through its usual path (check, queue, merge).

import { enforceSettings, type ProjectConfig } from '../config.ts';
import type { FactoryService } from '../service.ts';

/** Why this project's PRs cannot be merged from the dashboard, or null when they can. */
export async function mergeBlocked(service: FactoryService, p: ProjectConfig, actor: string | null): Promise<string | null> {
  if (service.cfg.deployment === 'team') return 'The team dashboard cannot tell who you are yet, so PRs are merged on GitHub.';
  if (!actor) return 'Set FACTORY_USER to your email (or set git user.email) and restart the factory to merge here.';
  if (!service.enforce || p.mode !== 'enforce') return 'This project is not in enforce mode, so the factory only watches: merge on GitHub.';
  if (enforceSettings(p).style === 'reviews') return 'This repository merges through GitHub reviews: approve and merge it on GitHub.';
  if ((await service.enforce.state.killed(p.id)).on) return 'The kill switch is on: the factory merges nothing until it is off.';
  return null;
}
