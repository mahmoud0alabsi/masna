// Where the Inbox list was scrolled to when a row was opened, so that coming back to the list
// lands on the same row. On a phone the list is the page: a row opens the task's own page, and the
// list is read again from the engine on the way back, after the browser has given up on restoring
// the scroll. Kept for the tab's lifetime only.

export const PLACE_KEY = 'sf.inbox.place';
/** A list drawn within this long of pressing Back is the one being come back to. */
export const BACK_MS = 5_000;

export interface Place {
  project: string;
  /** How far the window was scrolled (phones). */
  window: number;
  /** How far the work panel was scrolled (tablets, where the panel scrolls and the window does not). */
  panel: number;
}

const offset = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

export function writePlace(project: string, window: number, panel: number): string {
  return JSON.stringify({ project, window: offset(window), panel: offset(panel) } satisfies Place);
}

/**
 * The place to go back to, or null: what was saved must be for this project's list, and the list
 * must be drawn because Back was pressed, not because the Inbox was opened afresh.
 */
export function placeToRestore(raw: string | null, project: string, backAt: number | null, now: number): Place | null {
  if (!raw || backAt === null || now - backAt > BACK_MS || now < backAt) return null;
  try {
    const v = JSON.parse(raw) as Partial<Place> | null;
    if (!v || v.project !== project) return null;
    const place = { project, window: offset(v.window), panel: offset(v.panel) };
    return place.window || place.panel ? place : null;
  } catch {
    return null;
  }
}
