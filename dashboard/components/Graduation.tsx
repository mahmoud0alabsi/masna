import type { PrListView } from '@api/types.ts';
import { plural } from '../lib/words';

type TierStats = PrListView['report']['tiers'][number];

/** "Towards real auto-merge": how close each tier is to 30 settled PRs with no trouble. */
export function Graduation({ tiers, missedAutomation }: { tiers: TierStats[]; missedAutomation?: number }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-dim">
        A tier auto-merges only after 30 settled PRs it would have merged, with no reverts and at most 1.5% drawing a change request.
        {missedAutomation ? ` ${plural(missedAutomation, 'PR')} went to review and merged untouched: candidates for a looser rule.` : ''}
      </p>
      <ul className="flex flex-col gap-2">
        {tiers.map((t) => {
          const pct = Math.min(100, Math.round((t.settled / 30) * 100));
          const trouble = t.objections + t.reverts;
          return (
            <li key={t.tier} className="grid grid-cols-[5.5rem_1fr] items-center gap-x-3 gap-y-1 text-sm sm:grid-cols-[5.5rem_minmax(8rem,16rem)_auto_1fr]">
              <span className="font-medium">{t.tier.charAt(0).toUpperCase() + t.tier.slice(1)} risk</span>
              <span role="img" aria-label={`${t.settled} of 30 settled`} className="h-1.5 overflow-hidden rounded-full bg-line">
                <span className={`block h-full ${trouble ? 'bg-st-stuck' : t.graduates ? 'bg-st-done' : 'bg-st-working'}`} style={{ width: `${pct}%` }} />
              </span>
              <span className="mono text-xs text-dim">
                {t.settled}/30 · {plural(t.objections, 'objection')}, {plural(t.reverts, 'revert')}
              </span>
              <span className={`text-xs ${t.graduates ? 'font-medium text-st-done' : trouble ? 'text-st-stuck' : 'text-dim'}`}>{t.graduates ? 'Ready to auto-merge' : /settled PRs/.test(t.why) ? 'Not yet' : t.why}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
