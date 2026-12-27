// The policy in plain words.

import { Lock } from 'lucide-react';
import type { Policy, Tripwire } from '../../../src/policy';
import { riskChip } from '../../lib/chip';
import { tierAction, tierPaths } from '../../lib/rulesPage';
import { Chip } from '../Chip';

export const CARD = 'rounded-xl bg-sunk px-4 py-3.5 text-[13px] shadow-[inset_0_0_0_1px_var(--line)]';
export const CARD_H = 'text-[13px] font-[550]';
export const TIER_NAME = { low: 'Low', medium: 'Medium', high: 'High' } as const;
export const PATH_CHIP = 'code inline-flex max-w-full items-center gap-1.5 rounded-md bg-panel px-2 py-0.5 text-xs break-all ring-1 ring-line-2 ring-inset';

const Paths = ({ paths }: { paths: string[] }) => (
  <div className="flex flex-wrap gap-1.5">
    {paths.map((p, i) => (
      <span key={`${p}${i}`} className={PATH_CHIP}>
        {p}
      </span>
    ))}
  </div>
);

export function BuiltIn({ builtin }: { builtin: Tripwire[] }) {
  return (
    <details className="border-t border-line pt-2.5 text-dim">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden">
        <Lock aria-hidden className="size-3.5 shrink-0" />
        Built in and always on: CI workflows, the policy itself, agent instruction files.
      </summary>
      <div className="mt-2">
        <Paths paths={builtin.flatMap((t) => t.paths)} />
      </div>
    </details>
  );
}

function limitLine(policy: Policy, tier: 'low' | 'medium') {
  const l = policy.sizeLimits[tier];
  const parts = [l?.maxLines !== undefined && `${l.maxLines} lines`, l?.maxFiles !== undefined && `${l.maxFiles} files`].filter(Boolean);
  return parts.length ? `A ${tier} change over ${parts.join(' or ')} counts as ${tier === 'low' ? 'medium' : 'high'}.` : `No size limit for ${tier} changes.`;
}

export function PolicyRead({ policy, builtin }: { policy: Policy; builtin: Tripwire[] }) {
  const trips = [...policy.tripwires.map((t) => ({ name: t.name, reason: t.reason, paths: t.paths })), ...policy.contentTripwires.map((t) => ({ name: t.name, reason: t.reason, paths: [`added line matches ${t.added}`] }))];
  const lenses = Object.keys(policy.reviewLenses.byTier).length + policy.reviewLenses.byPath.length;
  const more = [
    lenses > 0 && 'specialist reviewers',
    policy.approvals.length > 0 && 'plan approvers',
    policy.proof.screenshots && 'screenshots of UI changes',
    policy.alwaysHumanAuthors.length > 0 && `pull requests by ${policy.alwaysHumanAuthors.join(', ')} always wait for you`,
    policy.llm.enabled && 'a model that can raise the risk',
  ].filter(Boolean);
  return (
    <>
      <section className={CARD}>
        <h2 className={`${CARD_H} mb-1`}>Risk levels</h2>
        {tierPaths(policy).map((t, i) => (
          <div key={t.tier} className={`grid grid-cols-[72px_minmax(0,1fr)] gap-3 py-3 ${i ? 'border-t border-line' : ''}`}>
            <Chip tone={riskChip(t.tier)} className="justify-self-start">
              {TIER_NAME[t.tier]}
            </Chip>
            <div className="flex flex-col gap-1.5">
              <b className="font-medium">
                {tierAction(policy, t.tier)}
                {policy.defaultTier === t.tier ? '. Also every file no rule covers.' : ''}
              </b>
              <Paths paths={t.paths.map((p) => p.path)} />
              {t.except.length > 0 && <p className="text-xs break-words text-dim">Except {t.except.join(', ')}</p>}
            </div>
          </div>
        ))}
      </section>
      <section className={CARD}>
        <h2 className={`${CARD_H} mb-1`}>Always needs you, whatever the risk</h2>
        {trips.map((t, i) => (
          <div key={`${t.name}${i}`} className={`grid gap-x-3 gap-y-1.5 py-2.5 sm:grid-cols-[180px_minmax(0,1fr)] ${i ? 'border-t border-line' : ''}`}>
            <div>
              <b className="font-medium break-words">{t.name}</b>
              {t.reason && <p className="text-xs text-dim">{t.reason}</p>}
            </div>
            <Paths paths={t.paths} />
          </div>
        ))}
        <BuiltIn builtin={builtin} />
      </section>
      <div className="grid gap-4 md:grid-cols-2">
        <section className={CARD}>
          <h2 className={`${CARD_H} mb-1.5`}>Size limits</h2>
          <p>{limitLine(policy, 'low')}</p>
          <p>{limitLine(policy, 'medium')}</p>
        </section>
        <section className={CARD}>
          <h2 className={`${CARD_H} mb-1.5`}>How changes are tested</h2>
          <p>
            Install: <span className="code text-xs break-all">{policy.pipeline.installCommand ?? 'nothing'}</span>
          </p>
          <p>
            Test: <span className="code text-xs break-all">{policy.pipeline.testCommand ?? 'not set'}</span>
          </p>
          <p className="text-dim">{policy.requireChecks ? 'Merging on its own also needs green CI.' : 'Merging on its own does not wait for CI.'}</p>
        </section>
      </div>
      {more.length > 0 && <p className="text-[13px] text-dim">The file also sets up: {more.join('; ')}.</p>}
    </>
  );
}
