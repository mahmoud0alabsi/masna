// Merges a challenger review into the reviewer's findings (the Careful workflow). Pure, so every
// outcome is unit-tested: confirmed findings stay, downgraded ones take the new severity, refuted
// ones go to the reviewer's final call (kept = contested, else withdrawn), and the challenger's own
// serious findings are added.

import type { ChallengeVerdict } from '../agents/prompts.ts';
import type { Finding } from './types.ts';

export interface DebateResult {
  findings: Finding[];
  withdrawn: Finding[];
  counts: { agreed: number; downgraded: number; contested: number; withdrawn: number; added: number };
}

export function mergeDebate(
  findings: Finding[],
  verdicts: ChallengeVerdict[],
  added: Finding[],
  finalCall: Map<number, { keep: boolean; reason: string }>,
): DebateResult {
  const out: Finding[] = [];
  const withdrawn: Finding[] = [];
  const counts = { agreed: 0, downgraded: 0, contested: 0, withdrawn: 0, added: 0 };
  findings.forEach((f, i) => {
    const v = verdicts.find((x) => x.finding === i + 1);
    if (!v || v.verdict === 'confirm') {
      // No verdict means the challenger did not object.
      counts.agreed++;
      out.push({ ...f, debate: 'agreed' });
    } else if (v.verdict === 'downgrade') {
      const lower = Math.min(v.severity!, f.priority ?? 5) as Finding['priority'];
      counts.downgraded++;
      out.push({ ...f, priority: lower, debate: 'downgraded', challenge: v.reason });
    } else if (finalCall.get(i + 1)?.keep === false) {
      counts.withdrawn++;
      withdrawn.push({ ...f, challenge: v.reason });
    } else {
      // Refuted, and the reviewer kept it (or did not answer): it stands, marked contested.
      counts.contested++;
      out.push({ ...f, debate: 'contested', challenge: v.reason });
    }
  });
  for (const f of added) {
    counts.added++;
    out.push({ ...f, debate: 'added' });
  }
  return { findings: out, withdrawn, counts };
}

export function debateSummary(who: string, c: DebateResult['counts'], note = ''): string {
  const parts = [
    c.agreed && `${c.agreed} agreed`, c.downgraded && `${c.downgraded} downgraded`, c.contested && `${c.contested} contested`,
    c.withdrawn && `${c.withdrawn} withdrawn`, c.added && `${c.added} added`,
  ].filter(Boolean);
  return `Challenged by ${who}: ${parts.length ? parts.join(', ') : 'nothing to argue about'}.${note ? ` ${note}` : ''}`;
}
