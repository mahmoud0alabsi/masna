import type { ReasonItem } from '@api/types.ts';

const BUILTIN = new Set(['review-controls', 'agent-instructions', 'test-weakening', 'prompt-injection']);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Fixed wording for reasons every policy can raise. */
const WORDS: Record<string, (detail?: string) => string> = {
  'review-controls': () => 'Changes review or CI settings',
  'agent-instructions': () => 'Changes instructions for agents',
  'test-weakening': () => 'Weakens or removes tests',
  'prompt-injection': () => 'Has text aimed at AI reviewers',
  size: (n) => `${n ?? 'Many'} lines, over the small-change limit`,
  'policy-medium': () => 'Medium risk always needs a person',
  'policy-high': () => 'High risk always needs a person',
  'policy-human': (tier) => `The policy sends ${tier ?? 'this'} risk to a person`,
  auto: (tier) => `${cap(tier ?? 'low')} risk with green CI merges on its own`,
  author: (login) => `${login ?? 'This author'} always needs a person`,
  draft: () => 'Still a draft',
  closed: () => 'Closed without merging',
  'ci-failing': () => 'CI is failing',
  'ci-running': () => 'Waiting for CI',
  'no-ci': () => 'No CI checks reported, and the policy requires them',
  ai: (tier) => `The AI check rated it ${tier ?? 'higher'} risk`,
  'ai-failed': () => 'The AI check failed, so it counts as high risk',
  'ai-concern': (c) => `AI concern: ${c ?? ''}`,
  'no-files': () => 'No changed files, so it uses the default risk',
  truncated: () => 'Diff too large to check in full',
  start: (rule) => (!rule || rule === 'default' ? 'No rule covers these files, so it starts as high risk' : `Starts at the risk of rule “${rule}”`),
};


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
export function whyItWaits(row: {
  decision: { verdict: string };
  reasons: ReasonItem[];
  outcome: { state: string } | null;
  ci?: 'passing' | 'failing' | 'running' | null;
  ciLive?: boolean;
  mergesAlone?: boolean;
}): string {
  if (row.outcome && row.outcome.state !== 'open') return '—';
  const v = row.decision.verdict;
  if ((v === 'blocked' || v === 'pending') && row.ciLive && row.ci === 'passing') return 'CI passes now; waiting for the gate to check again';
  if (v === 'blocked') return 'CI is failing';
  if (v === 'pending') return 'Waiting for CI';
  if (v === 'would_auto_merge') return row.mergesAlone === false ? 'Automatic merging is not on' : 'Not waiting: low risk';
  if (v === 'not_ready') {
    const r = row.reasons.find((x) => x.id === 'draft' || x.id === 'closed');
    return r ? reasonText(r) : 'Draft or not ready';
  }
  // A specific reason first; then a policy rule that keeps a medium or low PR from merging;
  // then the rule that set the starting risk; last "high always needs a person", which the Risk column already says.
  const GENERAL = new Set(['start', 'policy-medium', 'policy-human', 'policy-high', 'auto']);
  const main =
    row.reasons.find((r) => !GENERAL.has(r.id)) ??
    row.reasons.find((r) => r.id === 'policy-medium' || r.id === 'policy-human') ??
    row.reasons.find((r) => r.id === 'start') ??
    row.reasons[0];
  return main ? reasonText(main) : 'Needs a person';
}
