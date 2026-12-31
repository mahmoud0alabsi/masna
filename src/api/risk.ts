// The risk level the policy puts on each changed file: the same path rules and tripwires that set
// the task's own risk, so the Changes tab can say which files to look at hardest. Size limits are
// about the whole change, so they add nothing to a file. Pure.

import { BUILTIN_CONTENT_TRIPWIRES, BUILTIN_TRIPWIRES, evaluateDeterministic, type Policy } from '../policy.ts';
import type { ChangedFile, PullRequestFacts } from '../types.ts';
import type { FileRisk } from './types.ts';

/** `fired`: tripwires the gate or a content check set off, each as "name:path". */
export function fileRisks(policy: Policy, files: ChangedFile[], fired: string[], policyPath?: string): Map<string, FileRisk> {
  const result = evaluateDeterministic(policy, { files, additions: 0, deletions: 0 } as unknown as PullRequestFacts, policyPath);
  const reasons = new Map([...BUILTIN_TRIPWIRES, ...BUILTIN_CONTENT_TRIPWIRES, ...policy.tripwires, ...policy.contentTripwires].map((t) => [t.name, t.reason]));
  const hit = new Map<string, string>();
  for (const t of [...result.tripwires.map((t) => `${t.tripwire}:${t.path}`), ...fired]) {
    const i = t.indexOf(':');
    if (i > 0 && !hit.has(t.slice(i + 1))) hit.set(t.slice(i + 1), t.slice(0, i));
  }
  const out = new Map<string, FileRisk>();
  result.files.forEach((f, i) => {
    const wire = hit.get(f.path) ?? (files[i].previousPath ? hit.get(files[i].previousPath!) : undefined);
    if (wire) {
      const why = reasons.get(wire);
      out.set(f.path, { level: 'high', why: `Tripwire ${wire}${why ? `: ${why}` : ''}` });
    } else if (f.matchedRules.length) {
      const names = policy.rules.filter((r) => r.tier === f.tier && f.matchedRules.includes(r.name)).map((r) => r.name);
      out.set(f.path, { level: f.tier, why: `${names.length > 1 ? 'Rules' : 'Rule'} ${names.join(', ')}` });
    } else out.set(f.path, { level: f.tier, ...(f.tier === 'high' ? { noRule: true as const } : {}), why: `No rule covers it, so it counts as ${f.tier}` });
  });
  return out;
}
