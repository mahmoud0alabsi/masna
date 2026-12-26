'use client';

// The box a tab opens with: why the task needs the person, or on the Review tab what happened to
// it and what is going on, in a sentence or two. The sentence itself is chosen in
// lib/taskHead.ts. Under it, one line for each problem in the proof, with the way to the Proof tab.

import Link from 'next/link';
import { CircleAlert } from 'lucide-react';
import type { ProofProblem } from '../../lib/proof';
import type { Why } from '../../lib/taskHead';

const SEG = { file: 'code rounded-sm bg-panel px-1 text-[0.85em] ring-1 ring-line ring-inset', risk: '', bad: 'text-bad', ok: 'text-ok' } as const;
/** The heading's colour and the tint behind it, by who acts. */
const TONE: Record<Why['tone'], [string, string | null]> = {
  you: ['text-you', '--you-bg'],
  bad: ['text-bad', '--bad-bg'],
  agent: ['text-agent', '--agent-bg'],
  masna: ['text-masna', '--masna-bg'],
  ok: ['text-ok', '--ok-bg'],
  neutral: ['text-dim', null],
};

export function WhyBox({ why, ruleHref, problems = [], onProof }: {
  why: Why;
  /** Where the rule that decided can be read and changed. */
  ruleHref?: string;
  /** What in the proof the person must know before deciding, one line each. */
  problems?: ProofProblem[];
  /** Opens the Proof tab. */
  onProof?: () => void;
}) {
  const [ink, tint] = TONE[why.tone];
  const [before, after] = why.fine && why.code ? why.fine.split('{file}') : [why.fine, ''];
  return (
    <section
      aria-labelledby="why-h"
      className="rounded-xl bg-sunk px-5 py-4 ring-1 ring-line-2 ring-inset"
      style={tint ? { backgroundImage: `radial-gradient(60% 140% at 0% 0%, var(${tint}), transparent 70%)` } : undefined}
    >
      <h2 id="why-h" className={`flex items-center gap-[7px] text-xs font-medium ${ink}`}>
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
      {problems.length > 0 && (
        <ul aria-label="In the proof" className="mt-3 flex flex-col gap-1 border-t border-line pt-3">
          {problems.map(({ text, bad }, i) => (
            <li key={text} className="flex flex-wrap items-start gap-x-2 gap-y-0.5 text-[13px]">
              <CircleAlert aria-hidden className={`mt-0.5 size-4 shrink-0 ${bad ? 'text-bad' : 'text-you'}`} strokeWidth={1.75} />
              <span className={`min-w-0 [overflow-wrap:anywhere] ${bad ? 'text-bad' : 'text-ink'}`}>{text}</span>
              {onProof && i === problems.length - 1 && (
                <button type="button" onClick={onProof} className="sf-tap text-masna underline underline-offset-2 hover:opacity-80">
                  See the proof
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
