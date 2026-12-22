// "Approve and merge" from the dashboard: who may, and on which projects. A person approves the
// exact head they looked at; the enforcer merges it through its usual path (check, queue, merge).

import { enforceSettings, type ProjectConfig } from '../config.ts';
import type { FactoryService } from '../service.ts';

/** Why this project's PRs cannot be merged from the dashboard, or null when they can. */
export async function mergeBlocked(service: FactoryService, p: ProjectConfig, actor: string | null): Promise<string | null> {
  if (service.cfg.deployment === 'team') return 'The team dashboard cannot tell who you are yet, so PRs are merged on GitHub.';
  if (!actor) return 'Set MASNA_USER to your email (or set git user.email) and restart the factory to merge here.';
  if (!service.enforce || p.mode !== 'enforce') return 'This project is not in enforce mode, so the factory only watches: merge on GitHub.';
  if (enforceSettings(p).style === 'reviews') return 'This repository merges through GitHub reviews: approve and merge it on GitHub.';
  if ((await service.enforce.state.killed(p.id)).on) return 'The kill switch is on: the factory merges nothing until it is off.';
  return null;
}

/** Why this dashboard cannot change what happens to a PR's branch, or null when it can (any mode). */
/**
 * Once the current head is approved, what happens to the branch is settled: the merge is under way.
 * It opens again if Masna gives up on the merge, or a new commit voids the approval.
 */
export async function branchChoiceLocked(service: FactoryService, project: string, pr: number): Promise<boolean> {
  const st = service.enforce?.state;
  const [d] = await service.ledger.decisionHistory(project, pr);
  if (!st || !d) return false;
  if ((await st.approval(project, pr))?.sha !== d.headSha) return false;
  const refused = await st.refusal(project, pr);
  return !(refused && refused.sha === d.headSha && !refused.retrying);
}

export function branchBlocked(service: FactoryService, actor: string | null): string | null {
  if (service.cfg.deployment === 'team') return 'The team dashboard cannot tell who you are yet.';
  if (!actor) return 'Set MASNA_USER to your email (or set git user.email) and restart the factory to change this here.';
  return null;
}
