'use client';

// The top of the PR page: where the pull request stands, why, what has to be true before it merges,
// and what to do next, with the actions right there.

import { AlertTriangle, CheckCircle2, CircleDashed, CircleDot, GitMerge, Loader, XCircle, type LucideIcon } from 'lucide-react';
import type { CheckMark, PrStatus, StatusTone } from '../../lib/prStatus';

const BOX: Record<StatusTone, string> = {
  needs: 'border-amber/60 bg-amber/5',
  stuck: 'border-st-stuck/50 bg-st-stuck/5',
  done: 'border-st-done/40 bg-st-done/5',
  working: 'border-st-working/40 bg-st-working/5',
  idle: 'border-line bg-panel',
};
const INK: Record<StatusTone, string> = { needs: 'text-st-needs', stuck: 'text-st-stuck', done: 'text-st-done', working: 'text-st-working', idle: 'text-dim' };
const ICON: Record<StatusTone, LucideIcon> = { needs: CircleDot, stuck: AlertTriangle, done: GitMerge, working: Loader, idle: CircleDashed };
const MARK: Record<CheckMark, { icon: LucideIcon; cls: string; sr: string }> = {
  ok: { icon: CheckCircle2, cls: 'text-st-done', sr: 'done' },
  bad: { icon: XCircle, cls: 'text-st-stuck', sr: 'failing' },
  wait: { icon: CircleDashed, cls: 'text-st-needs', sr: 'waiting' },
  none: { icon: CircleDashed, cls: 'text-dim', sr: 'unknown' },
};
const H3 = 'text-xs font-semibold text-dim';
const LINK = 'inline-flex h-7 items-center rounded-md border border-line bg-panel px-2.5 text-xs font-medium hover:bg-raise';

export function PrStatusCard({
  s,
  gh,
  approve,
}: {
  s: PrStatus;
  gh: string | null;
  /** Opens the approve dialog, or a reason it cannot yet. */
  approve: { open(): void; blocked: string | null } | null;
}) {
  const Icon = ICON[s.tone];
  const action = (a: NonNullable<PrStatus['next'][number]['action']>) => {
    if (a === 'approve' && approve)
      return (
        <button type="button" onClick={approve.open} disabled={approve.blocked !== null} title={approve.blocked ?? undefined} className="inline-flex h-7 items-center rounded-md bg-amber px-2.5 text-xs font-semibold text-on-accent hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50">
          Approve and merge
        </button>
      );
    if (!gh) return null;
    const href = a === 'files' ? `${gh}/files` : a === 'checks' ? `${gh}/checks` : gh;
    const label = a === 'files' ? 'See the diff' : a === 'checks' ? 'See the checks' : 'Open on GitHub';
    return (
      <a href={href} target="_blank" rel="noreferrer" className={LINK}>
        {label}
      </a>
    );
  };
  const cols = [s.why.length > 0, s.checks.length > 0, s.next.length > 0].filter(Boolean).length;

  return (
    <section aria-labelledby="status-h" className={`flex flex-col gap-4 rounded-xl border p-5 ${BOX[s.tone]}`}>
      <div className="flex items-start gap-3">
        <Icon aria-hidden className={`mt-0.5 size-5 shrink-0 ${INK[s.tone]} ${s.tone === 'working' ? 'motion-safe:animate-spin [animation-duration:3s]' : ''}`} />
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id="status-h" className={`text-lg font-semibold ${INK[s.tone]}`}>
            {s.title}
          </h2>
          {s.lead && <p className="text-sm">{s.lead}</p>}
        </div>
      </div>
      {cols > 0 && (
        <div className={`grid gap-5 border-t border-line/70 pt-4 ${cols === 3 ? 'lg:grid-cols-3' : cols === 2 ? 'md:grid-cols-2' : ''}`}>
          {s.why.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className={H3}>{s.whyTitle}</h3>
              <ul className="flex flex-col gap-1.5 text-sm">
                {s.why.map((w) => (
                  <li key={w} className="flex gap-2">
                    <span aria-hidden className={`mt-2 size-1.5 shrink-0 rounded-full ${s.tone === 'idle' || s.tone === 'done' ? 'bg-dim' : 'bg-current ' + INK[s.tone]}`} />
                    <span>{w}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {s.checks.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className={H3}>Before it can merge</h3>
              <ul className="flex flex-col gap-1.5 text-sm">
                {s.checks.map((c) => {
                  const m = MARK[c.mark];
                  return (
                    <li key={c.label} className="flex items-start gap-2">
                      <m.icon aria-hidden className={`mt-0.5 size-4 shrink-0 ${m.cls}`} />
                      <span>
                        <span className="font-medium">{c.label}</span>
                        <span className="sr-only"> ({m.sr})</span>: <span className={c.mark === 'bad' ? 'text-st-stuck' : 'text-dim'}>{c.text}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {s.next.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className={H3}>What to do</h3>
              <ol className="flex flex-col gap-2 text-sm">
                {s.next.map((n, i) => (
                  <li key={n.text} className="flex items-start gap-2">
                    <span aria-hidden className="mono grid size-5 shrink-0 place-items-center rounded-full border border-line bg-panel text-xs">
                      {i + 1}
                    </span>
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span>{n.text}</span>
                      {n.action && action(n.action)}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
