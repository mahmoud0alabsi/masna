'use client';

// "In short": the PR in one sentence, then every reason with where it came from.

import type { ReasonKind, ReasonRow, Seg } from '../../lib/prStatus';
import { REASON_SOURCE } from '../../lib/prStatus';

const SEG: Record<NonNullable<Seg['tone']>, string> = { file: 'code text-[0.9em] text-ink bg-raise rounded px-1', risk: 'text-st-stuck', bad: 'text-st-stuck', ok: 'text-st-done' };
const TAG: Record<ReasonKind, string> = {
  tripwire: 'border-st-stuck/40 bg-st-stuck/10 text-st-stuck',
  rule: 'border-line bg-raise text-ink',
  policy: 'border-line bg-raise text-dim',
  size: 'border-amber/40 bg-amber/10 text-st-needs',
  ai: 'border-st-working/40 bg-st-working/10 text-st-working',
  author: 'border-amber/40 bg-amber/10 text-st-needs',
  ci: 'border-st-stuck/40 bg-st-stuck/10 text-st-stuck',
  state: 'border-line bg-raise text-dim',
  other: 'border-line bg-raise text-dim',
};

export function PrWhy({ sentence, rows, concerns, policy, riskTone }: { sentence: Seg[]; rows: ReasonRow[]; concerns: string[]; policy: string; riskTone: string }) {
  return (
    <section aria-labelledby="why-h" className="flex flex-col gap-4 rounded-xl border border-line bg-panel p-5">
      <h2 id="why-h" className="text-sm font-semibold text-dim">
        In short
      </h2>
      <p className="max-w-[60ch] text-lg leading-snug font-medium text-pretty sm:text-xl">
        {sentence.map((s, i) => (
          <span key={i} className={s.tone ? (s.tone === 'risk' ? riskTone : SEG[s.tone]) : undefined}>
            {s.text}
          </span>
        ))}
      </p>
      {rows.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-line pt-4">
          <h3 className="text-xs font-semibold text-dim">Every reason the gate gave</h3>
          <ul className="flex flex-col gap-2">
            {rows.map((r, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-sm">
                <span className={`inline-flex w-20 shrink-0 justify-center rounded-md border px-1.5 py-px text-xs font-medium ${TAG[r.kind]}`}>{REASON_SOURCE[r.kind]}</span>
                <span className="min-w-0 flex-1">
                  {r.text}
                  {r.detail && <span className="code ml-2 text-xs break-all text-dim">{r.detail}</span>}
                </span>
              </li>
            ))}
            {concerns.map((c) => (
              <li key={c} className="flex flex-wrap items-baseline gap-x-2.5 text-sm">
                <span className={`inline-flex w-20 shrink-0 justify-center rounded-md border px-1.5 py-px text-xs font-medium ${TAG.ai}`}>AI concern</span>
                <span className="min-w-0 flex-1">{c}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-dim">
            Decided under <code className="code">{policy}</code>. The AI check can raise the risk, never lower it.
          </p>
        </div>
      )}
    </section>
  );
}
