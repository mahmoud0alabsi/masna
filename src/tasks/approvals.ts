// Who may approve a task's plan. Rules live in the repo's policy file (read
// from the default branch) and are matched against the files the plan says it
// will touch. No matching rule means anyone may approve.

import picomatch from 'picomatch';
import type { Policy } from '../policy.ts';

export interface Actor {
  linearEmail?: string;
  email?: string;
}

/** Person keys from every rule matching any file, or null when no rule matches (anyone may approve). */
export function requiredApprovers(policy: Policy, files: string[]): string[] | null {
  const out: string[] = [];
  for (const rule of policy.approvals) {
    const match = picomatch(rule.paths, { dot: true });
    if (files.some((f) => match(f))) for (const who of rule.approvers) if (!out.includes(who)) out.push(who);
  }
  return out.length ? out : null;
}

/** The policy's person key for this actor, matched by Linear email or plain email. */
export function resolveActor(policy: Policy, actor: Actor): string | null {
  const emails = [actor.linearEmail, actor.email].filter(Boolean).map((e) => e!.toLowerCase());
  for (const [key, p] of Object.entries(policy.people)) if (p.linear && emails.includes(p.linear.toLowerCase())) return key;
  return null;
}

export function checkApproval(policy: Policy, files: string[], actor: Actor): { ok: true; who: string } | { ok: false; need: string[] } {
  const need = requiredApprovers(policy, files);
  const who = resolveActor(policy, actor);
  if (need === null) {
    const id = who ?? actor.linearEmail ?? actor.email;
    return id ? { ok: true, who: id } : { ok: false, need: [] };
  }
  return who && need.includes(who) ? { ok: true, who } : { ok: false, need };
}
