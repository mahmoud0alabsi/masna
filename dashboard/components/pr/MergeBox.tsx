'use client';

// The right column of the PR page: can it merge, what is left, and the button that merges it.

import { CheckCircle2, CircleDashed, CircleDot, GitMerge, Loader, TriangleAlert, XCircle, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { CheckMark, PrStatus, StatusTone } from '../../lib/prStatus';

const BOX: Record<StatusTone, string> = { needs: 'border-amber/60', stuck: 'border-st-stuck/50', done: 'border-st-done/40', working: 'border-st-working/40', idle: 'border-line' };
const HEAD: Record<StatusTone, string> = { needs: 'bg-amber/10', stuck: 'bg-st-stuck/10', done: 'bg-st-done/10', working: 'bg-st-working/10', idle: 'bg-raise/50' };
const INK: Record<StatusTone, string> = { needs: 'text-st-needs', stuck: 'text-st-stuck', done: 'text-st-done', working: 'text-st-working', idle: 'text-dim' };
const ICON: Record<StatusTone, LucideIcon> = { needs: CircleDot, stuck: TriangleAlert, done: GitMerge, working: Loader, idle: CircleDashed };
const MARK: Record<CheckMark, { icon: LucideIcon; cls: string; sr: string }> = {
  ok: { icon: CheckCircle2, cls: 'text-st-done', sr: 'done' },
  bad: { icon: XCircle, cls: 'text-st-stuck', sr: 'failing' },
  wait: { icon: CircleDashed, cls: 'text-st-needs', sr: 'waiting' },
  none: { icon: CircleDashed, cls: 'text-dim', sr: 'unknown' },
};
const SMALL = 'inline-flex h-7 shrink-0 items-center rounded-md border border-line bg-panel px-2.5 text-xs font-medium hover:bg-raise';

export function MergeBox({ s, gh, primary, hint, footer }: { s: PrStatus; gh: string | null; primary: ReactNode; hint: string | null; footer: ReactNode }) {
  const Icon = ICON[s.tone];
  return (
    <section aria-labelledby="merge-h" className={`flex flex-col overflow-hidden rounded-xl border-[1.5px] bg-panel ${BOX[s.tone]}`}>
      <div className={`flex items-start gap-3 border-b border-line px-5 py-4 ${HEAD[s.tone]}`}>
        <Icon aria-hidden className={`mt-0.5 size-5 shrink-0 ${INK[s.tone]}`} />
        <div className="flex min-w-0 flex-col">
          <h2 id="merge-h" className={`text-base font-semibold ${INK[s.tone]}`}>
            {s.title}
          </h2>
          {s.lead && <p className="text-sm text-dim">{s.lead}</p>}
        </div>
      </div>
      {s.checks.length > 0 && (
        <ul className="flex flex-col px-5">
          {s.checks.map((c) => {
            const m = MARK[c.mark];
            const href = c.href ?? (gh && c.action ? `${gh}/${c.action === 'files' ? 'files' : 'checks'}` : null);
            return (
              <li key={c.label} className="flex items-start gap-3 border-t border-line py-3 first:border-t-0">
                <m.icon aria-hidden className={`mt-0.5 size-4 shrink-0 ${m.cls}`} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-medium">
                    {c.label}
                    <span className="sr-only"> ({m.sr})</span>
                  </span>
                  <span className={`text-sm ${c.mark === 'bad' ? 'text-st-stuck' : 'text-dim'}`}>{c.text}</span>
                  {c.detail && <span className="mt-1.5 rounded-md border-l-2 border-st-stuck/60 bg-st-stuck/5 py-1.5 pr-2 pl-2.5">
                      <span title={c.detail} className="line-clamp-6 text-xs leading-snug [overflow-wrap:anywhere] text-ink">{c.detail}</span>
                    </span>}
                </div>
                {href && (
                  <a href={href} target="_blank" rel="noreferrer" className={SMALL}>
                    {c.action === 'files' ? 'Diff' : c.href ? 'Log' : 'Checks'}
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {(primary || hint) && (
        <div className="flex flex-col gap-2 border-t border-line px-5 py-4">
          {primary}
          {hint && <p className="text-center text-xs text-dim">{hint}</p>}
        </div>
      )}
      <div className="flex flex-col gap-1 border-t border-line bg-raise/30 px-5 py-3 text-xs text-dim">{footer}</div>
    </section>
  );
}
