import type { ReasonItem } from '@api/types.ts';

/** Fixed wording for reasons every policy can raise. */
const WORDS: Record<string, (detail?: string) => string> = {
  'review-controls': () => 'Changes review or CI settings',
  'agent-instructions': () => 'Changes instructions for agents',
  'test-weakening': () => 'Weakens or removes tests',
  'prompt-injection': () => 'Has text aimed at AI reviewers',
  auth: () => 'Touches login and PIN code',
  database: () => 'Changes the database schema',
  size: (n) => `${n ?? 'Many'} lines, over the small-change limit`,
  'policy-medium': () => 'Medium risk always needs a person',
  author: () => 'Author always needs a person',
  ai: (tier) => `The AI check rated it ${tier ?? 'higher'} risk`,
  start: (rule) => (!rule || rule === 'default' ? 'No rule covers these files, so it starts as high risk' : `Starts at the risk of rule “${rule}”`),
};

const BUILTIN = new Set(['review-controls', 'agent-instructions', 'test-weakening', 'prompt-injection']);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One reason in plain words. A project's own tripwire uses its policy's wording; unknown ids show as they are. */
export function reasonText(r: ReasonItem): string {
  if (r.id === 'raw') return r.text ?? '';
  if (r.text && !BUILTIN.has(r.id)) return cap(r.text);
  const w = WORDS[r.id];
  return w ? w(r.detail) : r.id;
}

/** Risk words for the PR list. */
export const RISK_LABEL: Record<'low' | 'medium' | 'high', string> = { low: 'Low', medium: 'Med', high: 'High' };

/** Why an open PR is waiting, in one line: the reason that set its tier, or what it waits on. */
export function whyItWaits(row: { decision: { verdict: string }; reasons: ReasonItem[]; outcome: { state: string } | null }): string {
  if (row.outcome && row.outcome.state !== 'open') return '—';
  const v = row.decision.verdict;
  if (v === 'blocked') return 'CI is failing';
  if (v === 'pending') return 'Waiting for CI';
  if (v === 'would_auto_merge') return 'Not waiting: low risk';
  if (v === 'not_ready') return 'Draft or not ready';
  const main = row.reasons.find((r) => r.id !== 'start' && r.id !== 'policy-medium') ?? row.reasons[0];
  return main ? reasonText(main) : 'Needs a person';
}
