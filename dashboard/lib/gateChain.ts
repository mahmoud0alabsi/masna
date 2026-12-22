// How the gate reached its verdict, as four boxes in a row: what changed, what the rules said,
// what the AI said, and the verdict. Pure, so each case is unit-tested.

import type { PrDetail } from '@api/types.ts';
import { reasonText } from './reasons.ts';
import { VERDICT_LABELS } from './words.ts';

export type GateTone = 'plain' | 'stuck' | 'needs' | 'done' | 'off';
export interface GateStep {
  kind: 'changed' | 'rules' | 'ai' | 'verdict';
  label: string;
  title: string;
  sub: string;
  tone: GateTone;
  /** This step set the verdict. */
  decided?: boolean;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const VERDICT_TONE: Record<string, GateTone> = { needs_human: 'needs', would_auto_merge: 'done', blocked: 'stuck', pending: 'plain', not_ready: 'off' };

export function gateChain(data: PrDetail): GateStep[] {
  const d = data.history[0];
  const add = data.files.reduce((n, f) => n + f.additions, 0);
  const del = data.files.reduce((n, f) => n + f.deletions, 0);
  const n = data.files.length;
  const changed: GateStep = {
    kind: 'changed',
    label: 'Changed',
    title: n ? `${n} file${n === 1 ? '' : 's'}, +${add} −${del}` : 'No file list',
    sub: n === 0 ? 'not recorded' : n === 1 ? data.files[0].path : `${data.files[0].path} and ${n - 1} more`,
    tone: 'plain',
  };
  // Tripwires are stored as name:path.
  const names = d.tripwires.map((t) => t.split(':')[0]);
  const trip = data.reasons.find((r) => names.includes(r.id));
  const start = data.reasons.find((r) => r.id === 'start');
  const rules: GateStep = trip
    ? { kind: 'rules', label: 'Tripwire', title: reasonText(trip), sub: trip.detail && names.length === 1 ? trip.detail : names.length > 1 ? `and ${names.length - 1} more` : 'sends it to a person', tone: 'stuck' }
    : {
        kind: 'rules',
        label: 'Rules',
        title: `${cap(d.deterministicTier)} risk`,
        sub: start?.detail && start.detail !== 'default' ? `rule “${start.detail}”` : start ? 'no rule covers these files' : 'from the policy',
        tone: d.deterministicTier === 'high' ? 'stuck' : 'plain',
      };
  const ai: GateStep = d.llm
    ? { kind: 'ai', label: 'AI classifier', title: `${cap(d.llm.tier)} risk`, sub: d.llm.summary, tone: d.llm.tier !== d.deterministicTier ? 'needs' : 'plain' }
    : {
        kind: 'ai',
        label: 'AI classifier',
        title: 'Skipped',
        sub: d.tripwires.length ? 'tripwire already decided' : d.deterministicTier === 'high' ? 'rules already said high' : 'off or no API key',
        tone: 'off',
      };
  // The policy allows it, but automatic merging is not on for this PR: a person merges it.
  const held = d.verdict === 'would_auto_merge' && data.mergesAlone === false && (!data.outcome || data.outcome.state === 'open');
  const verdict: GateStep = {
    kind: 'verdict',
    label: 'Verdict',
    title: held ? 'Needs you' : d.verdict === 'needs_human' ? (data.outcome && data.outcome.state !== 'open' ? 'Needed a person' : 'Needs you') : (VERDICT_LABELS[d.verdict as keyof typeof VERDICT_LABELS] ?? d.verdict),
    sub: `${d.finalTier} risk`,
    tone: data.outcome && data.outcome.state !== 'open' ? 'plain' : held ? 'needs' : (VERDICT_TONE[d.verdict] ?? 'plain'),
  };
  // Which step set the verdict: CI or a draft when the gate is holding it, else whichever step set the risk.
  if (d.verdict === 'blocked' || d.verdict === 'pending' || d.verdict === 'not_ready') verdict.decided = true;
  else if (d.llm && d.llm.tier !== d.deterministicTier && d.finalTier === d.llm.tier) ai.decided = true;
  else rules.decided = true;
  return [changed, rules, ai, verdict];
}
