import type { ReactNode } from 'react';
import { Skeleton, type SkeletonLayout } from './Skeleton';

/** Loading, empty and error states: every view has all three. */
export function State({ kind, text, layout, className, children }: { kind: 'loading' | 'empty' | 'error'; text?: string; layout?: SkeletonLayout; className?: string; children?: ReactNode }) {
  if (kind === 'loading') return <Skeleton layout={layout} label={text ?? 'Loading'} className={className} />;
  if (kind === 'error') {
    return (
      <div role="alert" className="rounded-xl border border-st-stuck/40 bg-st-stuck/10 px-5 py-4 text-sm">
        <strong className="text-st-stuck">Could not load this.</strong> <span className="text-ink">{text}</span>
        {children}
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-dashed border-line bg-panel/50 px-5 py-10 text-center text-sm text-dim">
      {text}
      {children}
    </div>
  );
}
