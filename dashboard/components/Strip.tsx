'use client';

import Link from 'next/link';
import type { StripCounts } from '@api/types.ts';
import type { StripKey } from '../lib/layout';

const CELLS: { key: StripKey; label: string; tone: string }[] = [
  { key: 'planned', label: 'planned', tone: '' },
  { key: 'building', label: 'building', tone: 'text-st-working' },
  { key: 'atGate', label: 'at the gate', tone: '' },
  { key: 'needsYou', label: 'need you', tone: 'text-st-needs' },
  { key: 'merged7d', label: 'merged (7d)', tone: 'text-st-done' },
  { key: 'brokeMain', label: 'broke main', tone: 'text-st-stuck' },
];

/** Six numbers across the top. Clicking one lights up its boxes on the canvas. */
export function Strip({ strip, project, active, onToggle }: { strip: StripCounts; project: string; active: StripKey | null; onToggle(k: StripKey): void }) {
  return (
    <div role="group" aria-label="Work in motion" className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-6">
      {CELLS.map((c) => {
        const n = strip[c.key];
        const inner = (
          <>
            <span className={`mono text-2xl leading-none ${n ? c.tone : 'text-dim'}`}>{n}</span>
            <span className="text-xs text-dim">{c.label}</span>
          </>
        );
        const cls = `flex flex-col items-start gap-1.5 bg-panel px-3 py-2.5 text-left transition-colors hover:bg-raise ${active === c.key ? 'bg-raise shadow-[inset_0_-2px_0_var(--teal)]' : ''}`;
        if (c.key === 'merged7d') {
          return (
            <Link key={c.key} href={`/p/${encodeURIComponent(project)}/prs?filter=all`} className={cls}>
              {inner}
            </Link>
          );
        }
        return (
          <button key={c.key} type="button" aria-pressed={active === c.key} onClick={() => onToggle(c.key)} className={cls}>
            {inner}
          </button>
        );
      })}
    </div>
  );
}
