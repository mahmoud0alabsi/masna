import type { ReasonItem } from './types.ts';

/** The tripwires every policy has; their wording lives in the dashboard, not the policy. */
const BUILTIN = new Set(['review-controls', 'agent-instructions', 'test-weakening', 'prompt-injection']);

/**
 * Turns a decision's stored reason strings into parts the dashboard can word plainly.
 * Tripwires come first (from the tripwires list, one per name), then size, the AI check,
 * the policy and author rules, anything unreadable as raw text, and last the starting tier.
 */
export function parseReasons(d: { reasons: string[]; tripwires: string[] }, policyReasons: Record<string, string>): ReasonItem[] {
  const trip: ReasonItem[] = [];
  const seen = new Set<string>();
  for (const t of d.tripwires) {
    const at = t.indexOf(':');
    const id = at === -1 ? t : t.slice(0, at);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const item: ReasonItem = { id };
    if (at !== -1 && t.slice(at + 1)) item.detail = t.slice(at + 1);
    if (!BUILTIN.has(id) && policyReasons[id]) item.text = policyReasons[id];
    trip.push(item);
  }
  const size: ReasonItem[] = [];
  const ai: ReasonItem[] = [];
  const rules: ReasonItem[] = [];
  const start: ReasonItem[] = [];
  const raw: ReasonItem[] = [];
  for (const r of d.reasons) {
    let m: RegExpExecArray | null;
    if (/^(content )?tripwire\b/i.test(r)) continue;
    if ((m = /^size escalation \w+→\w+: (\d+) lines/i.exec(r))) size.push({ id: 'size', detail: m[1] });
    else if (/^policy: medium tier → human/i.test(r)) rules.push({ id: 'policy-medium' });
    else if ((m = /^policy: (\w+) tier → human/i.exec(r))) rules.push({ id: 'policy-human', detail: m[1] });
    else if ((m = /^policy: (\w+) tier → auto/i.exec(r))) rules.push({ id: 'auto', detail: m[1] });
    else if (/^high tier always needs a human/i.test(r)) rules.push({ id: 'policy-high' });
    else if ((m = /^author (\S+) is in always_human_authors/i.exec(r))) rules.push({ id: 'author', detail: m[1] });
    else if (/^PR is a draft/i.test(r)) rules.push({ id: 'draft' });
    else if (/^PR closed without merge/i.test(r)) rules.push({ id: 'closed' });
    else if (/^CI checks failing/i.test(r)) rules.push({ id: 'ci-failing' });
    else if (/^CI checks still running/i.test(r)) rules.push({ id: 'ci-running' });
    else if (/^no CI checks reported/i.test(r)) rules.push({ id: 'no-ci' });
    else if (/^LLM classifier failed/i.test(r)) ai.push({ id: 'ai-failed' });
    else if ((m = /^LLM raised tier \w+→(\w+)/i.exec(r))) ai.push({ id: 'ai', detail: m[1].toLowerCase() });
    else if ((m = /^LLM concern: (.+)$/i.exec(r))) ai.push({ id: 'ai-concern', detail: m[1] });
    else if (/^PR has no changed files/i.test(r)) rules.push({ id: 'no-files' });
    else if (/^diff truncated/i.test(r)) rules.push({ id: 'truncated' });
    else if ((m = /^tier \w+ from .*\(rule ([^)]+)\)/i.exec(r))) start.push({ id: 'start', detail: m[1] });
    else if (/^tier \w+ from .*no rule matched/i.test(r)) start.push({ id: 'start', detail: 'default' });
    else raw.push({ id: 'raw', text: r });
  }
  return [...trip, ...size, ...ai, ...rules, ...raw, ...start];
}
