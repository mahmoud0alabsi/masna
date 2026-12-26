// The top of the window on a Mac: no grey title bar of the system. The close, minimise and zoom buttons
// are drawn by macOS over the page, in a row the dashboard leaves free at the top of its sidebar, and the
// page offers Back and Forward beside them. Linux and Windows keep their own title bar, and the page
// there looks as it does in a browser. main.ts answers these messages; preload.cts sends them.

/** The row the dashboard keeps for the buttons, from the window's top (dashboard/lib/windowTop.ts has the same; test/desktop.test.ts keeps the two equal). */
export const TOP_ROW = { top: 13, height: 26 } as const;
/** The buttons of macOS: three circles this wide, this far from the window's left edge. */
export const LIGHTS = { x: 16, size: 12 } as const;

/** Where macOS draws its buttons: in the middle of that row. */
export const lightsAt = (): { x: number; y: number } => ({ x: LIGHTS.x, y: TOP_ROW.top + (TOP_ROW.height - LIGHTS.size) / 2 });

/** The window's title bar: on a Mac none, with the buttons over the page; elsewhere the system's own. */
export function titleBar(platform: string = process.platform): { titleBarStyle?: 'hidden'; trafficLightPosition?: { x: number; y: number } } {
  return platform === 'darwin' ? { titleBarStyle: 'hidden', trafficLightPosition: lightsAt() } : {};
}

/** What the page must leave room for: `inset` the buttons are over it, `full` a Mac window in full screen (macOS hides them), null a title bar of the system. */
export type TopMode = 'inset' | 'full' | null;
export const topMode = (fullScreen: boolean, platform: string = process.platform): TopMode => (platform !== 'darwin' ? null : fullScreen ? 'full' : 'inset');

/** What the page is told about the window's top, and whether the window's history has a page behind or ahead. */
export interface WindowTop {
  top: TopMode;
  back: boolean;
  forward: boolean;
}

/**
 * `now` is asked as the page starts, before it paints (the answer is the TopMode); `get` asks for all of
 * it, `changed` tells the page, `go` asks to move in the history. test/desktop.test.ts keeps preload.cts equal.
 */
export const WINDOW_TOP = { now: 'masna:window-top-now', get: 'masna:window-top', changed: 'masna:window-top-changed', go: 'masna:go' } as const;

/** Where the page asked to go, when it is plainly back or forward; anything else is refused. */
export const goWhere = (v: unknown): 'back' | 'forward' | null => (v === 'back' || v === 'forward' ? v : null);
