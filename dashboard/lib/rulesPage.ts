// What the Rules page works out from a policy and from two versions of a file.

import type { Policy } from '../../src/policy.ts';

export type Tier = 'low' | 'medium' | 'high';
export const TIERS: Tier[] = ['low', 'medium', 'high'];

export interface TierPaths {
  tier: Tier;
  /** Every path of the tier, with the rule it is written in. */
  paths: { path: string; rule: number }[];
  except: string[];
  /** The rule a new path goes into; null when the tier has none yet. */
  first: number | null;
}

export function tierPaths(policy: Policy): TierPaths[] {
  return TIERS.map((tier) => {
    const rules = policy.rules.map((r, index) => ({ r, index })).filter((x) => x.r.tier === tier);
    return {
      tier,
      paths: rules.flatMap(({ r, index }) => r.paths.map((path) => ({ path, rule: index }))),
      except: [...new Set(rules.flatMap(({ r }) => r.exclude))],
      first: rules[0]?.index ?? null,
    };
  });
}

/** What happens to a change of this tier, in a few words. */
export function tierAction(policy: Policy, tier: Tier): string {
  if (tier === 'high') return 'Always waits for you';
  return policy.autoMerge[tier] === 'auto' ? 'May merge on its own, after checks and review' : 'Waits for you';
}

export interface DiffLine {
  kind: ' ' | '+' | '-';
  text: string;
  /** Its number in the new file, or in the old one for a removed line. */
  line: number;
}

const split = (text: string) => (text ? text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') : []);

/** The two files line by line (longest common subsequence). */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = split(before);
  const b = split(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  // Very large rewrites are shown as all removed, then all added.
  const big = x.length * y.length > 4_000_000;
  const common = Array.from({ length: big ? 1 : x.length + 1 }, () => new Uint32Array(big ? 1 : y.length + 1));
  if (!big) for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) common[i][j] = x[i] === y[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  const out: DiffLine[] = a.slice(0, head).map((text, i) => ({ kind: ' ', text, line: i + 1 }));
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (!big && i < x.length && j < y.length && x[i] === y[j]) out.push({ kind: ' ', text: y[j], line: head + ++j }), i++;
    else if (i < x.length && (big || j >= y.length || common[i + 1][j] >= common[i][j + 1])) out.push({ kind: '-', text: x[i], line: head + ++i });
    else out.push({ kind: '+', text: y[j], line: head + ++j });
  }
  for (let k = tail; k > 0; k--) out.push({ kind: ' ', text: b[b.length - k], line: b.length - k + 1 });
  return out;
}

/** The changed lines with a few around them; null marks lines left out. */
export function hunks(diff: DiffLine[], around = 2): (DiffLine | null)[] {
  const keep = diff.map(() => false);
  diff.forEach((l, i) => {
    if (l.kind !== ' ') for (let k = Math.max(0, i - around); k <= Math.min(diff.length - 1, i + around); k++) keep[k] = true;
  });
  const out: (DiffLine | null)[] = [];
  diff.forEach((l, i) => {
    if (keep[i]) out.push(l);
    else if (out.length && out.at(-1) !== null) out.push(null);
  });
  if (out.at(-1) === null) out.pop();
  return out;
}

/** The new file's lines that the change added or rewrote. */
export function changedLines(before: string, after: string): Set<number> {
  return new Set(diffLines(before, after).filter((l) => l.kind === '+').map((l) => l.line));
}
