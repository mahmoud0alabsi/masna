'use client';

// How the gate decided, as one row of steps; the step that set the verdict is marked.

import { ChevronRight, FileDiff, Flag, ListChecks, Sparkles, Scale, type LucideIcon } from 'lucide-react';
import type { GateStep, GateTone } from '../../lib/gateChain';

const BOX: Record<GateTone, string> = { plain: 'border-line bg-panel', stuck: 'border-st-stuck/60 bg-st-stuck/5', needs: 'border-amber bg-amber/10', done: 'border-st-done/60 bg-st-done/5', off: 'border-dashed border-line bg-transparent' };
const INK: Record<GateTone, string> = { plain: 'text-dim', stuck: 'text-st-stuck', needs: 'text-st-needs', done: 'text-st-done', off: 'text-dim' };
const ICON: Record<GateStep['kind'], LucideIcon> = { changed: FileDiff, rules: ListChecks, ai: Sparkles, verdict: Scale };

export function GateFlow({ steps, meta }: { steps: GateStep[]; meta: React.ReactNode }) {
  return (
    <section aria-labelledby="gate-h" className="flex flex-col rounded-xl border border-line bg-panel">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-5 py-3">
        <h2 id="gate-h" className="text-sm font-semibold">
          How the gate decided
        </h2>
        <span className="text-xs text-dim">{meta}</span>
      </div>
      <ol className="grid gap-2 p-5 pt-6 md:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] md:items-stretch">
        {steps.map((s, i) => {
          const Icon = s.kind === 'rules' && s.label === 'Tripwire' ? Flag : ICON[s.kind];
          return (
            <li key={s.kind} className="contents">
              {i > 0 && <ChevronRight aria-hidden className="size-4 self-center justify-self-center text-dim max-md:rotate-90" />}
              <div className={`relative flex min-w-0 flex-col gap-1 rounded-lg border px-3.5 py-3 ${BOX[s.tone]} ${s.decided ? 'ring-2 ring-offset-0 ' + (s.tone === 'stuck' ? 'ring-st-stuck/30' : s.tone === 'needs' ? 'ring-amber/30' : 'ring-line') : ''}`}>
                {s.decided && <span className="absolute -top-2.5 right-3 rounded bg-ink px-1.5 py-px text-[0.65rem] font-semibold whitespace-nowrap text-panel">Decided here</span>}
                <span className={`flex items-center gap-1.5 text-xs font-medium ${INK[s.tone]}`}>
                  <Icon aria-hidden className="size-3.5" />
                  {s.label}
                  
                </span>
                <span className={`text-sm font-semibold ${s.tone === 'off' ? 'text-dim' : 'text-ink'}`}>{s.title}</span>
                <span className={`line-clamp-2 text-xs text-dim ${s.kind === 'changed' || s.label === 'Tripwire' ? 'code break-words' : 'break-words'}`} title={s.sub}>
                  {/* let long paths wrap after a slash, not mid-name */}
                  {s.sub.replace(/\//g, '/\u200B')}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
