// What the task side of the split shows while another task is on its way. The list beside it never
// waits: only this pane does, and it keeps the task that was open for a moment instead of
// flashing a placeholder for a load that takes a few milliseconds. Pure, so it is tested alone.

/** How long the task that was open stays as it was before it is dimmed. */
export const HOLD_MS = 150;
/** How long it stays at all: past this the pane shows its own placeholder. */
export const GIVE_UP_MS = 1000;

/**
 * `task`: the task asked for. `held`: the one that was open, as it was. `dimmed`: the same, faded,
 * so the wait shows. `skeleton`: the pane's own placeholder. `error`: the task could not be read.
 */
export type PaneView = 'task' | 'held' | 'dimmed' | 'skeleton' | 'error';

export function paneView(p: { /** The task asked for is read. */ loaded: boolean; /** Reading it failed. */ failed: boolean; /** Another task was open before. */ previous: boolean; waitedMs: number }): PaneView {
  if (p.loaded) return 'task';
  if (p.failed) return 'error';
  if (!p.previous || p.waitedMs >= GIVE_UP_MS) return 'skeleton';
  return p.waitedMs >= HOLD_MS ? 'dimmed' : 'held';
}

/**
 * Whether the pane shows its loading line: with the dimmed task, and over a task shown from what
 * was kept of it (`refreshing`) once the fresh answer has taken as long as the dim waits for.
 */
export function paneLoads(p: { view: PaneView; refreshing: boolean; waitedMs: number }): boolean {
  return p.view === 'dimmed' || (p.view === 'task' && p.refreshing && p.waitedMs >= HOLD_MS);
}
