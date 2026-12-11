'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import type { CanvasItem, OrchestrationView } from '@api/types.ts';
import { layoutCanvas, matchesStrip, STAGE_TITLES, STAGES, type StripKey } from '../lib/layout';
import { BoxCard } from './Canvas';

/** The canvas on a phone: the same columns, as sections you scroll through. */
export function StageList({ view, highlight, selectedId, onSelect }: { view: OrchestrationView; highlight: StripKey | null; selectedId: string | null; onSelect(item: CanvasItem): void }) {
  const layout = useMemo(() => layoutCanvas(view), [view]);
  return (
    <div className="flex flex-col gap-4">
      {STAGES.map((s) => {
        const col = layout.columns[s];
        return (
          <section key={s} aria-labelledby={`stage-${s}`} className="flex flex-col gap-2">
            <h2 id={`stage-${s}`} className="flex items-baseline gap-2 text-sm">
              <span className="font-semibold">{STAGE_TITLES[s]}</span>
              <span className="font-mono text-xs text-dim">{view.items.filter((i) => i.stage === s).length}</span>
            </h2>
            {col.length === 0 ? (
              <p className="text-xs text-dim">Nothing here.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {col.map((b) =>
                  'count' in b ? (
                    <li key={b.id}>
                      <Link href={b.href} className="block rounded-md border border-dashed border-line px-3 py-2 text-center text-sm text-dim">
                        +{b.count} more
                      </Link>
                    </li>
                  ) : (
                    <li key={b.id}>
                      <BoxCard item={b.item} fromTask={b.fromTask} dim={highlight !== null && !matchesStrip(b.item, highlight)} selected={b.id === selectedId} onSelect={onSelect} />
                    </li>
                  ),
                )}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
