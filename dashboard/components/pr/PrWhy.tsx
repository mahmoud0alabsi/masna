'use client';

// The pull request in one sentence, then every reason the gate gave, with where each came from.

import type { ReasonKind, ReasonRow, Seg } from '../../lib/prStatus';
import { REASON_SOURCE } from '../../lib/prStatus';
import { chipClass, type ChipTone } from '../../lib/chip';

const SEG: Record<NonNullable<Seg['tone']>, string> = { file: 'code text-[0.9em] text-ink bg-sunk rounded-sm px-1', risk: 'text-bad', bad: 'text-bad', ok: 'text-ok' };
const TAG: Record<ReasonKind, ChipTone> = { tripwire: 'bad', rule: 'neutral', policy: 'neutral', size: 'you', ai: 'masna', author: 'you', ci: 'bad', state: 'neutral', other: 'neutral' };
const tag = (tone: ChipTone) => `${chipClass(tone)} w-[84px] justify-center`;

export function PrWhy({ sentence, rows, concerns, policy, riskTone }: {
  /** Left out where the page already leads with it (the task page's "why" box). */
  sentence?: Seg[];
  rows: ReasonRow[];
  concerns: string[];
  policy: string;
  riskTone: string;
}) {
  if (!sentence && rows.length === 0 && concerns.length === 0) return null;
  return (
    <section aria-labelledby="why-rows-h" className="flex flex-col gap-3">
      {sentence && (
        <p className="max-w-[62ch] font-display text-lg leading-[1.45] font-[450] tracking-[-0.02em] text-pretty">
          {sentence.map((s, i) => (
            <span key={i} className={s.tone ? (s.tone === 'risk' ? riskTone : SEG[s.tone]) : undefined}>
              {s.text}
            </span>
          ))}
        </p>
      )}
      {(rows.length > 0 || concerns.length > 0) && (
        <div className="flex flex-col gap-2">
          <h3 id="why-rows-h" className="text-[13px] font-[550]">
            Every reason the gate gave
          </h3>
          <ul className="flex flex-col">
            {rows.map((r, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-line py-2 text-[13px]">
                <span className={tag(TAG[r.kind])}>{REASON_SOURCE[r.kind]}</span>
                <span className="min-w-0 flex-1">
                  {r.text}
                  {r.detail && <span className="code ml-2 text-xs break-all text-dim">{r.detail}</span>}
                </span>
              </li>
            ))}
            {concerns.map((c) => (
              <li key={c} className="flex flex-wrap items-baseline gap-x-3 border-t border-line py-2 text-[13px]">
                <span className={tag('masna')}>AI concern</span>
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
