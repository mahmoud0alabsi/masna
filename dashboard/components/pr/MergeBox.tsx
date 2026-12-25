'use client';

// Can the pull request merge and what is left: as a box with the button that merges it (the PR
// page), or as the list of checks alone (the task page, where the button is on the action bar).

import { CheckCircle2, CircleDashed, XCircle, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Check, CheckMark, PrStatus, StatusTone } from '../../lib/prStatus';
import { Button } from '../ui/button';

const DOT: Record<StatusTone, string> = { needs: 'bg-you', stuck: 'bg-bad', done: 'bg-ok', working: 'bg-masna', idle: 'bg-faint' };
const INK: Record<StatusTone, string> = { needs: 'text-you', stuck: 'text-bad', done: 'text-ok', working: 'text-masna', idle: 'text-dim' };
const MARK: Record<CheckMark, { icon: LucideIcon; cls: string; sr: string }> = {
  ok: { icon: CheckCircle2, cls: 'text-ok', sr: 'done' },
  bad: { icon: XCircle, cls: 'text-bad', sr: 'failing' },
  wait: { icon: CircleDashed, cls: 'text-you', sr: 'waiting' },
  none: { icon: CircleDashed, cls: 'text-dim', sr: 'unknown' },
};

/** What has to be true before the pull request merges, each with its mark and a link to the evidence. */
export function MergeChecks({ checks, gh }: { checks: Check[]; gh: string | null }) {
  return (
    <ul className="flex flex-col">
      {checks.map((c) => {
        const m = MARK[c.mark];
        const href = c.href ?? (gh && c.action ? `${gh}/${c.action === 'files' ? 'files' : 'checks'}` : null);
        return (
          <li key={c.label} className="flex items-start gap-3 border-t border-line py-2.5">
            <m.icon aria-hidden className={`mt-0.5 size-4 shrink-0 ${m.cls}`} strokeWidth={1.75} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-[13px] font-medium">
                {c.label}
                <span className="sr-only"> ({m.sr})</span>
              </span>
              <span className={`text-[13px] ${c.mark === 'bad' ? 'text-bad' : 'text-dim'}`}>{c.text}</span>
              {c.detail && (
                <span className="mt-1.5 rounded-md bg-bad-bg px-2.5 py-1.5">
                  <span title={c.detail} className="line-clamp-6 text-xs leading-snug [overflow-wrap:anywhere] text-ink">{c.detail}</span>
                </span>
              )}
            </div>
            {href && (
              <Button asChild variant="outline" size="sm">
                <a href={href} target="_blank" rel="noreferrer">
                  {c.action === 'files' ? 'Diff' : c.href ? 'Log' : 'Checks'}
                </a>
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function MergeBox({ s, gh, primary, hint, footer }: { s: PrStatus; gh: string | null; primary: ReactNode; hint: string | null; footer: ReactNode }) {
  return (
    <section aria-labelledby="merge-h" className="flex flex-col overflow-hidden rounded-xl bg-sunk ring-1 ring-line ring-inset">
      <div className="flex items-start gap-2.5 px-4 pt-3.5 pb-3">
        <span aria-hidden className={`mt-[7px] size-2 shrink-0 rounded-full ${DOT[s.tone]}`} />
        <div className="flex min-w-0 flex-col">
          <h2 id="merge-h" className={`text-[13px] font-[550] ${INK[s.tone]}`}>
            {s.title}
          </h2>
          {s.lead && <p className="text-[13px] text-dim">{s.lead}</p>}
        </div>
      </div>
      {s.checks.length > 0 && (
        <div className="px-4">
          <MergeChecks checks={s.checks} gh={gh} />
        </div>
      )}
      {(primary || hint) && (
        <div className="flex flex-col gap-2 border-t border-line px-4 py-3.5">
          {primary}
          {hint && <p className="text-center text-xs text-dim">{hint}</p>}
        </div>
      )}
      <div className="flex flex-col gap-1 border-t border-line px-4 py-3 text-xs text-dim">{footer}</div>
    </section>
  );
}
