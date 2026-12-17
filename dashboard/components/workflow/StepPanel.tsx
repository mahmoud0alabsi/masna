'use client';

// The step you clicked: what waits there now, what it does, this project's settings for it,
// and its last days.

import Link from 'next/link';
import type { PipelineStage } from '@api/types.ts';
import { ago, durationText, usd } from '../../lib/format';
import { TONE } from './StepNodeCard';

const LINK = 'underline decoration-line underline-offset-2 hover:decoration-ink';
const H3 = 'text-sm font-semibold';

function href(project: string, kind: 'task' | 'pr', ref: number) {
  return `/p/${encodeURIComponent(project)}/${kind === 'task' ? 'tasks' : 'prs'}/${ref}`;
}
const ref = (kind: 'task' | 'pr', n: number) => (kind === 'task' ? `Task #${n}` : `#${n}`);

export function StepPanel({ s, project, days, now, mine }: { s: PipelineStage; project: string; days: number; now: number; mine: boolean }) {
  const t = TONE[s.on ? s.actor : 'off'];
  const rate = s.stats.runs && s.stats.ok !== s.stats.runs ? Math.round((s.stats.ok / s.stats.runs) * 100) : null;
  return (
    <section aria-labelledby="step-h" className="flex flex-col gap-5 rounded-xl border border-line bg-panel p-5">
      <header className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id="step-h" className="text-lg font-semibold">
            {s.title}
          </h2>
          <span className={`flex items-center gap-1.5 text-sm ${t.chip}`}>
            <span aria-hidden className={`size-2 rounded-full ${t.dot}`} />
            {s.on ? `Done by ${t.label.toLowerCase() === 'you' ? 'you' : `the ${t.label.toLowerCase()}`}` : 'Off'}
          </span>
          <span className="text-sm text-dim">{s.path === 'task' ? 'Tasks the factory builds' : mine ? 'Your PRs and the factory’s' : 'Every PR on the repository'}</span>
        </div>
        <p className="max-w-3xl text-sm text-dim">{s.does}</p>
        {!s.on && s.off && <p className="text-sm">Off in this project: {s.off}</p>}
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className={H3}>Here now {s.now.length > 0 && <span className="font-normal text-dim">({s.now.length})</span>}</h3>
          {s.now.length === 0 ? (
            <p className="text-sm text-dim">Nothing is here right now.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line rounded-md border border-line">
              {s.now.map((i) => (
                <li key={`${i.kind}-${i.ref}`} className="flex flex-col gap-0.5 px-3 py-2">
                  <Link href={href(project, i.kind, i.ref)} className={`break-words text-sm ${LINK}`}>
                    <span className="text-dim">{ref(i.kind, i.ref)}</span> {i.title}
                  </Link>
                  <span className={`text-xs ${i.stuck ? 'text-st-stuck' : 'text-dim'}`}>
                    {i.stuck ? `Stuck: ${i.stuck}` : [i.note, i.since ? ago(i.since, now) : ''].filter(Boolean).join(', ')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-2">
          <h3 className={H3}>Settings for this project</h3>
          <dl className="flex flex-col divide-y divide-line rounded-md border border-line text-sm">
            {s.config.map((c) => (
              <div key={c.label} className="flex flex-col gap-0.5 px-3 py-2">
                <dt className="flex items-baseline justify-between gap-2 text-xs text-dim">
                  {c.label}
                  {c.edit === 'policy' ? (
                    <span title="Lives in .factory/policy.yml in the repository; change it with a reviewed PR.">in policy.yml</span>
                  ) : c.edit ? (
                    <Link href={c.edit} className={LINK}>
                      Change
                    </Link>
                  ) : null}
                </dt>
                <dd className="break-words">{c.value}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="flex min-w-0 flex-col gap-2">
          <h3 className={H3}>Last {days} days</h3>
          <dl className="grid grid-cols-2 gap-2">
            <div className="rounded-md border border-line px-3 py-2">
              <dt className="text-xs text-dim">{s.stats.label || 'runs'}</dt>
              <dd className="text-xl font-semibold tabular-nums">{s.stats.runs}</dd>
            </div>
            {rate !== null && (
              <div className="rounded-md border border-line px-3 py-2">
                <dt className="text-xs text-dim">succeeded</dt>
                <dd className="text-xl font-semibold tabular-nums">{rate}%</dd>
              </div>
            )}
            {s.stats.medianMs !== null && (
              <div className="rounded-md border border-line px-3 py-2">
                <dt className="text-xs text-dim">{s.id === 'approve' ? 'typical wait for you' : 'typical time'}</dt>
                <dd className="text-xl font-semibold tabular-nums">{durationText(s.stats.medianMs)}</dd>
              </div>
            )}
            {s.stats.costUsd !== null && (
              <div className="rounded-md border border-line px-3 py-2">
                <dt className="text-xs text-dim">cost</dt>
                <dd className="text-xl font-semibold tabular-nums">{usd(s.stats.costUsd)}</dd>
              </div>
            )}
            {s.stats.stuck > 0 && (
              <div className="rounded-md border border-st-stuck/50 px-3 py-2">
                <dt className="text-xs text-st-stuck">got stuck</dt>
                <dd className="text-xl font-semibold tabular-nums text-st-stuck">{s.stats.stuck}</dd>
              </div>
            )}
          </dl>
          {s.breakdown.length > 0 && (
            <p className="text-sm text-dim">{s.breakdown.map((b) => `${b.n} ${b.label}`).join(', ')}</p>
          )}
          {s.recent.length > 0 && (
            <>
              <h3 className={`${H3} pt-2`}>Latest</h3>
              <ul className="flex flex-col gap-1.5 text-sm">
                {s.recent.map((r, i) => (
                  <li key={`${r.kind}-${r.ref}-${i}`} className="flex items-baseline gap-2">
                    <span
                      className={`size-1.5 shrink-0 translate-y-[-1px] rounded-full ${r.ok === null ? 'bg-line' : r.ok ? 'bg-st-done' : 'bg-st-stuck'}`}
                      role="img"
                      aria-label={r.ok === null ? 'no result yet' : r.ok ? 'succeeded' : 'failed'}
                    />
                    <Link href={href(project, r.kind, r.ref)} className={`min-w-0 flex-1 truncate ${LINK}`}>
                      <span className="text-dim">{ref(r.kind, r.ref)}</span> {r.title}
                    </Link>
                    <span className="shrink-0 text-xs text-dim">{[r.note, r.at ? ago(r.at, now) : ''].filter(Boolean).join(', ')}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
