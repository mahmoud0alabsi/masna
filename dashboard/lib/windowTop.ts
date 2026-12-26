// The top of the window in the Masna desktop app on a Mac. There the window has no title bar: macOS
// draws its close, minimise and zoom buttons over the page, so the page keeps a row free for them at
// the top of the sidebar and puts Back, Forward and the sidebar's fold button in that row. In a
// browser, and in the app on Linux and Windows, none of this applies and the page looks as it always did.
//
// The app marks <html> with data-masna-top before the page paints (desktop/src/preload.cts), and the
// styles move things by that mark (the `mactop` and `lights` variants in app/globals.css), so nothing
// jumps. What is here is what the page's own code decides: which controls it draws where.

/** `inset`: the Mac's buttons are over the page. `full`: a Mac window in full screen, where macOS hides them. null: a title bar of the system, or a browser. */
export type TopMode = 'inset' | 'full' | null;

export interface WindowTop {
  top: TopMode;
  /** The window's history has a page behind this one. */
  back: boolean;
  /** And one ahead. */
  forward: boolean;
}

export const NO_TOP: WindowTop = { top: null, back: false, forward: false };

/** The row kept for the Mac's buttons, from the window's top (desktop/src/window-top.ts has the same; test/desktop.test.ts keeps the two equal). */
export const TOP_ROW = { top: 13, height: 26 } as const;
/** The Mac's three buttons: this wide each, this far apart, this far from the window's left edge. */
export const LIGHTS = { x: 16, size: 12, gap: 8 } as const;
/** How far from the window's left edge the buttons end. */
export const LIGHTS_END = LIGHTS.x + 3 * LIGHTS.size + 2 * LIGHTS.gap;

export const TOP_ATTR = 'data-masna-top';

export const topMode = (v: unknown): TopMode => (v === 'inset' || v === 'full' ? v : null);

/** What the app said about its window, when it is all there; null when it refused or said something else. */
export function readWindowTop(v: unknown): WindowTop | null {
  const t = v as Partial<WindowTop> | null | undefined;
  if (!t || typeof t !== 'object' || typeof t.back !== 'boolean' || typeof t.forward !== 'boolean') return null;
  if (t.top !== null && t.top !== 'inset' && t.top !== 'full') return null;
  return { top: t.top, back: t.back, forward: t.forward };
}

export interface WindowCalls {
  windowTop(): Promise<unknown>;
  /** Calls `heard` when the window went into or out of full screen, or moved in its history; the answer stops it. */
  onWindowTop(heard: (now: unknown) => void): () => void;
  goBack(): void;
  goForward(): void;
}

/** The app's calls for its window when the page runs inside it; null in a browser, or in an app too old to have them. */
export function windowCalls(w: unknown): WindowCalls | null {
  const app = (w as { masnaDesktop?: Partial<WindowCalls> } | null | undefined)?.masnaDesktop;
  if (!app || typeof app.windowTop !== 'function' || typeof app.onWindowTop !== 'function' || typeof app.goBack !== 'function' || typeof app.goForward !== 'function') return null;
  return app as WindowCalls;
}

export interface TopLayout {
  /**
   * Where Back, Forward and the fold button are. `logo`: the fold button beside the logo, as in a
   * browser (and Back and Forward with it in full screen on a Mac). `row`: in the row of their own
   * above the logo, right of the Mac's buttons. `strip`: the fold button under the symbol of the folded
   * sidebar, as in a browser. `header`: at the start of the header, because the folded sidebar is
   * narrower than the Mac's buttons.
   */
  controls: 'logo' | 'row' | 'strip' | 'header';
  /** Back and Forward are shown: only in the app on a Mac. */
  arrows: boolean;
  /** Which part leaves room for the Mac's buttons: the sidebar's top row, the header's left end, or nothing. */
  gap: 'sidebar' | 'header' | null;
}

/** The top of a window wide enough for the sidebar. On a phone-wide window the sidebar is a drawer, and the header alone leaves the room. */
export function topLayout(top: TopMode, collapsed: boolean): TopLayout {
  if (top === null) return { controls: collapsed ? 'strip' : 'logo', arrows: false, gap: null };
  if (collapsed) return { controls: 'header', arrows: true, gap: top === 'inset' ? 'header' : null };
  return top === 'inset' ? { controls: 'row', arrows: true, gap: 'sidebar' } : { controls: 'logo', arrows: true, gap: null };
}
