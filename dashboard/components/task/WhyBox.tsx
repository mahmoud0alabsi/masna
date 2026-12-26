'use client';

// Why the task needs the person, in a sentence or two, at the top of the tab it opens on. The
// sentence itself is chosen in lib/taskHead.ts.

import Link from 'next/link';
import type { Why } from '../../lib/taskHead';

const SEG = { file: 'code rounded-sm bg-panel px-1 text-[0.85em] ring-1 ring-line ring-inset', risk: '', bad: 'text-bad', ok: 'text-ok' } as const;

export function WhyBox({ why, ruleHref }: { why: Why; /** Where the rule that decided can be read and changed. */ ruleHref?: string }) {
  const bad = why.tone === 'bad';
  const [before, after] = why.fine && why.code ? why.fine.split('{file}') : [why.fine, ''];
  return (
    <section
      aria-labelledby="why-h"
      className="rounded-xl bg-sunk px-5 py-4 ring-1 ring-line-2 ring-inset"
      style={{ backgroundImage: `radial-gradient(60% 140% at 0% 0%, var(${bad ? '--bad-bg' : '--you-bg'}), transparent 70%)` }}
    >
      <h2 id="why-h" className={`flex items-center gap-[7px] text-xs font-medium ${bad ? 'text-bad' : 'text-you'}`}>
        <span aria-hidden className="size-1.5 rounded-full bg-current shadow-[0_0_0_3px_color-mix(in_srgb,currentColor_22%,transparent)]" />
        {why.heading}
      </h2>
      <p className="mt-1 max-w-[62ch] font-display text-lg leading-[1.45] font-[450] tracking-[-0.02em] text-pretty text-ink [overflow-wrap:anywhere]">
        {why.lead.map((s, i) => (
          <span key={i} className={s.tone ? SEG[s.tone] : undefined}>
            {s.text}
          </span>
        ))}
      </p>
      {why.fine && (
        <p className="mt-2 text-xs text-dim [overflow-wrap:anywhere]">
          {before}
          {why.code && <code className="code rounded-sm bg-panel px-1 ring-1 ring-line ring-inset">{why.code}</code>}
          {after}
          {why.rule && ruleHref && (
            <>
              {' '}
              <Link href={ruleHref} className="text-masna underline underline-offset-2">
                See the rule
              </Link>
            </>
          )}
        </p>
      )}
    </section>
  );
}
