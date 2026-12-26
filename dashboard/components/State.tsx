import type { ReactNode } from 'react';
import { Skeleton, type SkeletonLayout } from './Skeleton';

/** Loading, empty and error states: every view has all three. */
export function State({
  kind,
  text,
  layout,
  className,
  rows,
  notice,
  now,
  children,
}: {
  kind: 'loading' | 'empty' | 'error';
  /** loading: what is being read, for a screen reader only; the placeholder shows no words. */
  text?: string;
  layout?: SkeletonLayout;
  className?: string;
  /** loading: see Skeleton. */
  rows?: number;
  notice?: boolean;
  now?: boolean;
  children?: ReactNode;
}) {
  if (kind === 'loading') return <Skeleton layout={layout} label={text ?? 'Loading'} className={className} rows={rows} notice={notice} now={now} />;
  if (kind === 'error') {
    return (
      <div role="alert" className="rounded-lg bg-bad-bg px-4 py-3 text-[13px]">
        <strong className="font-semibold text-bad">Could not load this.</strong> <span className="text-ink">{text}</span>
        {children}
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-dashed border-line-2 px-5 py-10 text-center text-[13px] text-dim">
      {text}
      {children}
    </div>
  );
}
