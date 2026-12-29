// What the task side of the split shows while another task is on its way. The list beside it never
// waits: only this pane does. It keeps the task that was open, dimmed under a loading line, until
// the next one is read, however long that takes; with no task to keep it stays empty under the
// same line. It never draws a placeholder of a task. Pure, so it is tested alone.

/** How long the task that was open stays as it was before it is dimmed and the line shows. */
export const HOLD_MS = 150;
/** Past this the pane also says in words that it is still loading, so a hung request is not silent. */
export const SLOW_MS = 8000;

/**
 * `task`: the task asked for. `held`: the one that was open, as it was. `dimmed`: the same, faded,
 * so the wait shows. `empty`: nothing was open before, so there is nothing to keep. `error`: the
 * task could not be read.
 */
export type PaneView = 'task' | 'held' | 'dimmed' | 'empty' | 'error';

export function paneView(p: { /** The task asked for is read. */ loaded: boolean; /** Reading it failed. */ failed: boolean; /** Another task was open before. */ previous: boolean; waitedMs: number }): PaneView {
  if (p.loaded) return 'task';
  if (p.failed) return 'error';
  if (!p.previous) return 'empty';
  return p.waitedMs >= HOLD_MS ? 'dimmed' : 'held';
}

/**
 * Whether the pane shows its loading line: with the dimmed task, in the empty pane once the wait
 * is long enough to notice, and over a task shown from what was kept of it (`refreshing`) once the
 * fresh answer has taken as long as the dim waits for.
 */
export function paneLoads(p: { view: PaneView; refreshing: boolean; waitedMs: number }): boolean {
  if (p.view === 'dimmed') return true;
  if (p.view === 'empty') return p.waitedMs >= HOLD_MS;
  return p.view === 'task' && p.refreshing && p.waitedMs >= HOLD_MS;
}

/** Whether the wait is long enough to say so in words, over the dimmed task or in the empty pane. */
export function paneSlow(p: { view: PaneView; waitedMs: number }): boolean {
  return (p.view === 'dimmed' || p.view === 'empty') && p.waitedMs >= SLOW_MS;
}

/** How long a task may trail its own news before the pane says so in words. */
export const SAY_MS = 500;

/**
 * The words over an open task whose new state is on its way: the list shows it first, so a pane
 * that takes a while says what it is doing. `event` is the news it has not caught up with yet.
 * Null while there is none, or the wait is too short to read about.
 */
export function catchingUp(event: string | null, waitedMs: number): string | null {
  if (!event || waitedMs < SAY_MS) return null;
  return event === 'task.planned' ? 'Plan ready. Opening it…' : 'Updating this task…';
}
