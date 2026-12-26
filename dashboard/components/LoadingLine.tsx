import { Loader2 } from 'lucide-react';

// The app's one way to say "this is still what was here, the new content is on its way": a thin
// line moving along the top edge of the pane that waits, over content that stays (dimmed when it
// is no longer the thing asked for). A pane with nothing to keep shows a skeleton instead.

/** For the content under the line while it is not what was asked for: a step back, without a jump. */
export const WAIT_FADE = 'transition-opacity duration-[120ms] ease-out';
export const WAIT_DIM = 'opacity-[0.55]';

/**
 * Goes inside the pane that waits, which must be positioned (`relative`). It is always in the page
 * so it can fade in and out; a screen reader hears its label only while it shows.
 */
export function LoadingLine({ show, label = 'Loading', className = '' }: { show: boolean; label?: string; className?: string }) {
  return (
    <div role="status" data-on={show || undefined} className={`sf-loadline ${className}`}>
      {show && <span className="sr-only">{label}</span>}
    </div>
  );
}

/** The same wait, small: for the row or the button that asked. Still for people who ask for less motion. */
export function Spinner({ className = '' }: { className?: string }) {
  return <Loader2 aria-hidden className={`size-3.5 shrink-0 motion-safe:animate-spin ${className}`} />;
}
