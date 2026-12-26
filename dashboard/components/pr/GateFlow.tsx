'use client';

// How the gate decided, as one row of steps; the step that set the verdict is marked.

import { ChevronRight, FileDiff, Flag, ListChecks, Sparkles, Scale, type LucideIcon } from 'lucide-react';
import type { GateStep, GateTone } from '../../lib/gateChain';

const BOX: Record<GateTone, string> = { plain: 'bg-sunk shadow-card', stuck: 'bg-sunk shadow-card', needs: 'bg-sunk shadow-card', done: 'bg-sunk shadow-card', off: 'outline-1 -outline-offset-1 outline-dashed outline-line-2' };
const INK: Record<GateTone, string> = { plain: 'text-dim', stuck: 'text-bad', needs: 'text-you', done: 'text-ok', off: 'text-faint' };
const ICON: Record<GateStep['kind'], LucideIcon> = { changed: FileDiff, rules: ListChecks, ai: Sparkles, verdict: Scale };

function Steps({ steps, className = '' }: { steps: GateStep[]; className?: string }) {
  return (
    <ol className={`grid gap-2 ${className} md:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] md:items-stretch`}>
      {steps.map((s, i) => {
        const Icon = s.kind === 'rules' && s.label === 'Tripwire' ? Flag : ICON[s.kind];
        return (
          <li key={s.kind} className="contents">
            {i > 0 && <ChevronRight aria-hidden className="size-4 self-center justify-self-center text-faint max-md:rotate-90" />}
            <div className={`relative flex min-w-0 flex-col gap-1 rounded-[10px] px-3.5 py-3 ${BOX[s.tone]}`}>
              {s.decided && <span className="absolute -top-2 right-3 rounded-sm bg-ink px-1.5 py-px text-[11px] font-medium whitespace-nowrap text-panel">Decided here</span>}
              <span className={`flex items-center gap-1.5 text-xs font-medium ${INK[s.tone]}`}>
                <Icon aria-hidden className="size-3.5" strokeWidth={1.75} />
                {s.label}
              </span>
              <span className={`text-[13px] font-[550] ${s.tone === 'off' ? 'text-dim' : 'text-ink'}`}>{s.title}</span>
              <span className={`line-clamp-2 text-xs text-dim ${s.kind === 'changed' || s.label === 'Tripwire' ? 'code break-words' : 'break-words'}`} title={s.sub}>
                {/* let long paths wrap after a slash, not mid-name */}
                {s.sub.replace(/\//g, '/\u200B')}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function GateFlow({ steps, meta, heading = true }: { steps: GateStep[]; meta?: React.ReactNode; /** False where the place it stands in already has the title. */ heading?: boolean }) {
  if (!heading)
    return (
      <section aria-label="The gate's steps">
        <Steps steps={steps} />
      </section>
    );
  return (
    <section aria-labelledby="gate-h" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="gate-h" className="text-[13px] font-[550]">
          How the gate decided
        </h2>
        <span className="text-xs text-dim">{meta}</span>
      </div>
      <Steps steps={steps} className="pt-2" />
    </section>
  );
}
