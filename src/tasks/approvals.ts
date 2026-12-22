// Who may approve a task's plan. Rules live in the repo's policy file (read
// from the default branch) and are matched against the files the plan says it
// will touch. No matching rule means anyone may approve.

import picomatch from 'picomatch';
import { evaluateDeterministic, type Policy } from '../policy.ts';
import type { PullRequestFacts } from '../types.ts';

export interface Actor {
  linearEmail?: string;
  /** A GitHub login: whoever moved a card on the GitHub board. */
  github?: string;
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

/** The policy's person key for this actor, matched by GitHub login, Linear email or plain email. */
export function resolveActor(policy: Policy, actor: Actor): string | null {
  const emails = [actor.linearEmail, actor.email].filter(Boolean).map((e) => e!.toLowerCase());
  for (const [key, p] of Object.entries(policy.people)) if (p.linear && emails.includes(p.linear.toLowerCase())) return key;
  if (actor.github) for (const [key, p] of Object.entries(policy.people)) if (p.github?.toLowerCase() === actor.github.toLowerCase()) return key;
  return null;
}

/**
 * How to name a person on GitHub or Linear, where an email address should not show: a GitHub no-reply
 * address gives its username; any other address gives `login` when known, else the part before the @.
 */
export function publicName(who: string, login?: string | null): string {
  if (!who.includes('@')) return who;
  const noreply = /^(?:\d+\+)?([^@+]+)@users\.noreply\.github\.com$/i.exec(who);
  return noreply?.[1] ?? login ?? (who.split('@')[0] || 'unknown');
}

export function checkApproval(policy: Policy, files: string[], actor: Actor): { ok: true; who: string } | { ok: false; need: string[] } {
  const need = requiredApprovers(policy, files);
  const who = resolveActor(policy, actor);
  if (need === null) {
    const id = who ?? actor.linearEmail ?? actor.email ?? actor.github;
    return id ? { ok: true, who: id } : { ok: false, need: [] };
  }
  return who && need.includes(who) ? { ok: true, who } : { ok: false, need };
}

/**
 * Whether a plan may start without a person, when the workflow allows that: every file it names
 * is low risk under the policy, no tripwire matches, and no approver rule covers any of them.
 * A plan that names no files is never low risk.
 */
export function planIsLowRisk(policy: Policy, files: string[]): { ok: boolean; why: string } {
  if (!files.length) return { ok: false, why: 'the plan names no files' };
  if (requiredApprovers(policy, files)) return { ok: false, why: 'the plan touches files with named approvers' };
  const facts = { files: files.map((path) => ({ path, status: 'modified', additions: 0, deletions: 0 })), additions: 0, deletions: 0 } as unknown as PullRequestFacts;
  const r = evaluateDeterministic(policy, facts);
  if (r.tripwires.length) return { ok: false, why: `tripwire ${r.tripwires[0].tripwire} on ${r.tripwires[0].path}` };
  if (r.tier !== 'low') return { ok: false, why: `the plan touches ${r.tier}-risk files` };
  return { ok: true, why: 'every file the plan names is low risk' };
}
